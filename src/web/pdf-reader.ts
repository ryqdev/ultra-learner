import {
  AnnotationLayer,
  AnnotationMode,
  getDocument,
  type OnProgressParameters,
  type PDFDocumentProxy,
  type PDFDocumentLoadingTask,
  type PDFPageProxy,
  type RenderTask,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import { TextLayerBuilder } from "pdfjs-dist/legacy/web/pdf_viewer.mjs";

import { activationPath, keepOnlyActivationPath } from "../lib/activation.ts";
import { documentTitle, pdfFileValidationError, pdfOpenErrorMessage } from "../lib/files.ts";
import { pagesRailStartsOpen } from "../lib/layout.ts";
import {
  MAX_ZOOM,
  MIN_ZOOM,
  type PageSpan,
  clampPage,
  nextZoom,
  pageAtPosition,
  readingProgress,
  rescaledScrollOffset,
  trailingPageSpace,
  zoomLabel,
} from "../lib/reader.ts";
import { PDF_ASSET_OPTIONS } from "./pdf-assets.ts";
import { ReaderPdfDownloadManager } from "./pdf-download-manager.ts";
import { ReaderPdfLinkService } from "./pdf-link-service.ts";

// The width of a thumbnail in the rail, in CSS pixels.
const THUMBNAIL_WIDTH = 132;
// Draw thumbnails one rail-height beyond the visible ones so ordinary scrolling rarely shows a blank.
const THUMBNAIL_PRELOAD_MARGIN = "100% 0px";
// Reserve page slots in concurrent batches while laying out a long document.
const PAGE_SIZE_BATCH = 16;
// Pages this far outside the reading viewport are rendered ahead of the learner.
const PAGE_RENDER_PREFETCH_VIEWPORTS = 1;
// Pages farther than this from the reading viewport release their canvases and layers.
const PAGE_RENDER_KEEP_VIEWPORTS = 2;
// Space the fit calculation reserves around a page so it does not touch the reader edges.
const PAGE_FIT_GUTTER = 56;
const DEFAULT_PAGE_SIZE = { width: 612, height: 792 };

export interface PdfReaderElements {
  readerView: HTMLElement;
  readerScroller: HTMLElement;
  pagesToggle: HTMLButtonElement;
  readerLoading: HTMLElement;
  loadingDetail: HTMLElement;
  readerError: HTMLElement;
  errorMessage: HTMLElement;
  pageStack: HTMLElement;
  thumbnailList: HTMLElement;
  documentTitle: HTMLElement;
  pageInput: HTMLInputElement;
  pageCount: HTMLElement;
  zoomOut: HTMLButtonElement;
  zoomIn: HTMLButtonElement;
  zoomValue: HTMLElement;
  fitButton: HTMLButtonElement;
  progressLabel: HTMLElement;
}

export interface PdfReaderCallbacks {
  onFileAccepted: () => void;
  /** Called when the current page changes, including when a document first opens. */
  onPageShown?: (page: number) => void;
  onToast: (message: string) => void;
}

interface ReaderState {
  document: PDFDocumentProxy | null;
  loadingTask: PDFDocumentLoadingTask | null;
  filename: string;
  page: number;
  zoom: number;
  fitScale: number;
  optionalContentConfigPromise: ReturnType<PDFDocumentProxy["getOptionalContentConfig"]> | null;
  pageSizes: PageSize[];
  layoutVersion: number;
}

interface PageSize {
  width: number;
  height: number;
}

type PageRenderState = "idle" | "rendering" | "rendered" | "failed";

interface PageView {
  number: number;
  size: PageSize;
  frame: HTMLDivElement;
  placeholder: HTMLDivElement;
  surface: HTMLDivElement | null;
  textLayer: TextLayerBuilder | null;
  annotationLayer: AnnotationLayer | null;
  pendingTextLayer: TextLayerBuilder | null;
  pendingAnnotationLayer: AnnotationLayer | null;
  renderTask: RenderTask | null;
  renderToken: number;
  state: PageRenderState;
  width: number;
  height: number;
}

interface RenderedPageSpan extends PageSpan {
  left: number;
  width: number;
}

interface ScrollAnchor {
  page: number;
  topOffset: number;
  leftOffset: number;
  width: number;
  height: number;
}

interface PdfDestinationKind {
  name?: string;
}

interface PdfDestinationLocation {
  x: number | null;
  y: number | null;
}

function isRenderingCancelled(error: unknown): boolean {
  return error instanceof Error
    && (error.name === "RenderingCancelledException" || error.name === "AbortException");
}

export class PdfReaderController {
  private readonly state: ReaderState = {
    document: null,
    loadingTask: null,
    filename: "",
    page: 1,
    zoom: 1,
    fitScale: 1,
    optionalContentConfigPromise: null,
    pageSizes: [],
    layoutVersion: 0,
  };

  private resizeTimer: number | undefined;
  private scrollFrame: number | null = null;
  private activationTarget: Element | null = null;
  private releasedShell: HTMLElement | null = null;
  private openFileVersion = 0;
  private loadVersion = 0;
  private loadingInitialPage = false;
  private pageViews: PageView[] = [];
  private pageSpans: RenderedPageSpan[] = [];
  private pageRenderQueue: PageView[] = [];
  private desiredPageRenders = new Set<PageView>();
  private pageRenderWorker: Promise<void> | null = null;
  private pageGap = 0;
  private thumbnailRenderTask: RenderTask | null = null;
  private thumbnailObserver: IntersectionObserver | null = null;
  // Thumbnails near the visible part of the rail that still need drawing, oldest first.
  private readonly pendingThumbnails = new Set<HTMLButtonElement>();
  private thumbnailWorker: Promise<void> | null = null;
  private readonly linkService: ReaderPdfLinkService;
  private readonly downloadManager = new ReaderPdfDownloadManager();

  public constructor(
    private readonly elements: PdfReaderElements,
    private readonly callbacks: PdfReaderCallbacks,
  ) {
    this.linkService = new ReaderPdfLinkService(this, callbacks.onToast);
    this.bindEvents();
    this.setControlsLoading();
  }

  public get page(): number {
    return this.state.page;
  }

  public get pageCount(): number {
    return this.state.document?.numPages ?? 0;
  }

  public get documentLoaded(): boolean {
    return this.state.document !== null;
  }

  public reset(): void {
    this.openFileVersion += 1;
    this.cancelCurrentWork();
    this.state.filename = "";
    this.state.page = 1;
    this.state.zoom = 1;
    this.state.fitScale = 1;
    this.elements.documentTitle.textContent = "Document";
    this.elements.pageStack.replaceChildren();
    this.elements.pageStack.hidden = true;
    this.hideLoading();
    this.elements.readerError.hidden = true;
    this.setControlsLoading();
    this.clearSelection();
  }

  public showReader(): void {
    this.elements.readerLoading.hidden = false;
    this.elements.readerError.hidden = true;
    this.elements.pageStack.hidden = true;
    this.setSidebarOpen(pagesRailStartsOpen(window.innerWidth));
  }

  public async loadPdf(data: Uint8Array, filename: string, initialPage = 1): Promise<boolean> {
    this.showReader();
    this.setLoading("Parsing PDF…");
    this.setControlsLoading();
    this.elements.documentTitle.textContent = documentTitle(filename);
    this.cancelCurrentWork();
    this.refreshLayoutMetrics();
    const loadVersion = ++this.loadVersion;

    try {
      const loadingTask = getDocument({ data, ...PDF_ASSET_OPTIONS });
      this.state.loadingTask = loadingTask;
      loadingTask.onProgress = ({ loaded, total }: OnProgressParameters) => {
        if (loadVersion !== this.loadVersion) return;
        if (total > 0) this.elements.loadingDetail.textContent = `Reading document… ${Math.round((loaded / total) * 100)}%`;
      };

      const pdf = await loadingTask.promise;
      if (loadVersion !== this.loadVersion) {
        await loadingTask.destroy();
        return false;
      }

      this.state.document = pdf;
      this.linkService.setDocument(pdf);
      this.state.filename = filename;
      this.state.optionalContentConfigPromise = pdf.getOptionalContentConfig({ intent: "display" });
      this.elements.pageCount.textContent = String(pdf.numPages);
      this.elements.pageInput.max = String(pdf.numPages);
      document.title = `${documentTitle(filename)} — Ultra Learner`;
      this.clearSelection();

      this.setLoading("Laying out pages…");
      const pageSizes = await this.measurePageSizes(pdf, loadVersion);
      if (!pageSizes || loadVersion !== this.loadVersion || pdf !== this.state.document) return false;
      if (pageSizes.length === 0) throw new Error("This PDF contains no pages.");

      this.state.pageSizes = pageSizes;
      this.state.page = clampPage(initialPage, pdf.numPages);
      this.state.zoom = 1;
      this.refreshLayoutMetrics();
      const initialSize = pageSizes[this.state.page - 1] ?? pageSizes[0]!;
      this.state.fitScale = this.calculateFitScale(initialSize);
      this.buildPageViews(pageSizes);
      this.updatePageGeometry();
      this.refreshPageSpans();
      // The reserved page frames can add a scrollbar after the first fit measurement.
      const fittedScale = this.calculateFitScale(initialSize);
      if (fittedScale !== this.state.fitScale) {
        this.state.fitScale = fittedScale;
        this.updatePageGeometry();
        this.refreshPageSpans();
      }

      this.loadingInitialPage = true;
      try {
        this.scrollToPageTop(this.state.page);
        this.setLoading(`Rendering page ${this.state.page}…`);
        const initialView = this.pageView(this.state.page);
        if (initialView) await this.renderPage(initialView, pdf, this.state.layoutVersion);
      } finally {
        if (loadVersion === this.loadVersion) this.loadingInitialPage = false;
      }
      if (loadVersion !== this.loadVersion || pdf !== this.state.document) return false;

      this.hideLoading();
      this.elements.readerError.hidden = true;
      this.updateControls();
      const pageBeforeSync = this.state.page;
      this.syncViewport();
      if (this.state.page === pageBeforeSync) this.callbacks.onPageShown?.(this.state.page);
      void this.renderThumbnails(pdf);
      return true;
    } catch (error) {
      if (loadVersion === this.loadVersion) {
        this.cancelCurrentWork();
        this.showError(error);
      }
      return false;
    }
  }

  public async goToPage(requestedPage: number): Promise<void> {
    if (!this.state.document) {
      this.elements.pageInput.value = String(this.state.page);
      return;
    }
    const nextPage = clampPage(requestedPage, this.pageCount);
    this.scrollToPageTop(nextPage);
    this.setCurrentPage(nextPage);
    this.elements.pageInput.value = String(this.state.page);
    this.syncViewport();
  }

  public async goToDestination(page: number, explicitDestination: readonly unknown[]): Promise<void> {
    const pdf = this.state.document;
    if (!pdf) return;
    const nextPage = clampPage(page, this.pageCount);
    const location = this.destinationLocation(explicitDestination);
    if (!location) {
      await this.goToPage(nextPage);
      return;
    }

    const pdfPage = await pdf.getPage(nextPage);
    if (pdf !== this.state.document) return;
    const span = this.pageSpans.find((candidate) => candidate.page === nextPage);
    if (!span) return;
    const scale = this.state.fitScale * this.state.zoom;
    const viewport = pdfPage.getViewport({ scale });
    const y = location.y ?? pdfPage.view[3]!;
    const [left, top] = viewport.convertToViewportPoint(location.x ?? 0, y);
    this.elements.readerScroller.scrollTo({
      top: Math.max(0, span.top + top),
      left: Math.max(0, span.left + left),
    });
    this.syncViewport();
  }

  public async setOptionalContentState(action: unknown): Promise<void> {
    const pdf = this.state.document;
    if (!pdf) return;
    const configuration = await (this.state.optionalContentConfigPromise
      ?? pdf.getOptionalContentConfig({ intent: "display" }));
    if (pdf !== this.state.document) return;
    configuration.setOCGState(action as Parameters<typeof configuration.setOCGState>[0]);
    this.state.optionalContentConfigPromise = Promise.resolve(configuration);
    this.redrawPages();
  }

  public async changeZoom(direction: -1 | 1): Promise<void> {
    const zoom = nextZoom(this.state.zoom, direction);
    if (zoom === this.state.zoom || !this.state.document) return;
    this.relayoutPages(() => {
      this.state.zoom = zoom;
    });
  }

  public async fitPage(): Promise<void> {
    if (!this.state.document) return;
    const size = this.state.pageSizes[this.state.page - 1];
    if (!size) return;
    const fitScale = this.calculateFitScale(size);
    if (this.state.zoom === 1 && fitScale === this.state.fitScale) return;
    this.relayoutPages(() => {
      this.state.zoom = 1;
      this.state.fitScale = fitScale;
    });
  }

  public toggleSidebar(): void {
    this.setSidebarOpen(this.elements.readerView.classList.contains("sidebar-hidden"));
  }

  public closeSidebar(): void {
    this.setSidebarOpen(false);
  }

  private setSidebarOpen(open: boolean): void {
    this.elements.readerView.classList.toggle("sidebar-hidden", !open);
    this.elements.pagesToggle.setAttribute("aria-expanded", String(open));
    this.elements.pagesToggle.title = open ? "Hide page thumbnails" : "Show page thumbnails";
  }

  public refreshLayout(): void {
    if (!this.state.document) return;
    this.refreshLayoutMetrics();
    if (this.state.zoom === 1) {
      const size = this.state.pageSizes[this.state.page - 1];
      if (size) {
        const fitScale = this.calculateFitScale(size);
        if (fitScale !== this.state.fitScale) {
          this.relayoutPages(() => {
            this.state.fitScale = fitScale;
          });
          return;
        }
      }
    }
    this.updatePageTailSpacing();
    this.refreshPageSpans();
    this.syncViewport();
  }

  /** Open a local file and report whether it became the document on screen. */
  public async openFile(file: File): Promise<boolean> {
    const validationError = pdfFileValidationError(file);
    if (validationError) {
      this.callbacks.onToast(validationError);
      return false;
    }

    const openVersion = ++this.openFileVersion;
    this.showReader();
    this.setLoading("Reading local file…");
    this.setControlsLoading();
    this.elements.documentTitle.textContent = documentTitle(file.name);
    this.callbacks.onFileAccepted();

    let data: Uint8Array;
    try {
      data = new Uint8Array(await file.arrayBuffer());
    } catch (error) {
      if (openVersion === this.openFileVersion) {
        this.cancelCurrentWork();
        this.showError(error);
      }
      return false;
    }
    if (openVersion !== this.openFileVersion) return false;

    // PDF.js may transfer this buffer to its worker. Nothing reuses it: saving
    // the session uploads the File again rather than holding a second copy.
    const loaded = await this.loadPdf(data, file.name);
    return loaded && openVersion === this.openFileVersion;
  }

  public destroy(): void {
    this.openFileVersion += 1;
    this.cancelCurrentWork();
    window.clearTimeout(this.resizeTimer);
  }

  private bindEvents(): void {
    const { elements } = this;
    elements.pageInput.addEventListener("change", () => void this.goToPage(Number(elements.pageInput.value)));
    elements.pageInput.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      void this.goToPage(Number(elements.pageInput.value));
      elements.pageInput.blur();
    });
    elements.zoomOut.addEventListener("click", () => void this.changeZoom(-1));
    elements.zoomIn.addEventListener("click", () => void this.changeZoom(1));
    elements.fitButton.addEventListener("click", () => void this.fitPage());
    elements.thumbnailList.addEventListener("click", (event) => {
      const target = event.target instanceof Element ? event.target.closest<HTMLButtonElement>("[data-page]") : null;
      if (target) void this.goToPage(Number(target.dataset.page));
    });
    document.addEventListener("click", (event) => this.noteActivation(event.target), true);
    elements.readerScroller.addEventListener("scroll", () => {
      if (this.scrollFrame !== null) return;
      this.scrollFrame = window.requestAnimationFrame(() => {
        this.scrollFrame = null;
        this.syncViewport();
      });
    }, { passive: true });
    window.addEventListener("resize", () => {
      window.clearTimeout(this.resizeTimer);
      this.resizeTimer = window.setTimeout(() => {
        this.refreshLayout();
      }, 180);
    });
  }

  /** Drop a text selection that belongs to a page or document no longer shown. */
  private clearSelection(): void {
    window.getSelection()?.removeAllRanges();
  }

  private async measurePageSizes(pdf: PDFDocumentProxy, loadVersion: number): Promise<PageSize[] | null> {
    const sizes = new Array<PageSize>(pdf.numPages);
    let fallback = DEFAULT_PAGE_SIZE;
    for (let start = 0; start < pdf.numPages; start += PAGE_SIZE_BATCH) {
      if (loadVersion !== this.loadVersion) return null;
      const end = Math.min(start + PAGE_SIZE_BATCH, pdf.numPages);
      const batch = await Promise.all(
        Array.from({ length: end - start }, async (_, offset): Promise<PageSize | null> => {
          try {
            const page = await pdf.getPage(start + offset + 1);
            const viewport = page.getViewport({ scale: 1 });
            return { width: viewport.width, height: viewport.height };
          } catch {
            return null;
          }
        }),
      );
      if (loadVersion !== this.loadVersion) return null;
      for (let offset = 0; offset < batch.length; offset += 1) {
        const measured = batch[offset];
        if (measured) fallback = measured;
        sizes[start + offset] = measured ?? fallback;
      }
    }
    return sizes;
  }

  private createPageView(number: number, size: PageSize): PageView {
    const frame = document.createElement("div");
    frame.className = "canvas-frame";
    frame.dataset.page = String(number);
    const placeholder = document.createElement("div");
    placeholder.className = "page-placeholder";
    placeholder.textContent = `Page ${number}`;
    frame.append(placeholder);
    return {
      number,
      size,
      frame,
      placeholder,
      surface: null,
      textLayer: null,
      annotationLayer: null,
      pendingTextLayer: null,
      pendingAnnotationLayer: null,
      renderTask: null,
      renderToken: 0,
      state: "idle",
      width: 0,
      height: 0,
    };
  }

  private buildPageViews(sizes: readonly PageSize[]): void {
    const fragment = document.createDocumentFragment();
    this.pageViews = sizes.map((size, index) => {
      const view = this.createPageView(index + 1, size);
      fragment.append(view.frame);
      return view;
    });
    this.elements.pageStack.replaceChildren(fragment);
    this.elements.pageStack.hidden = false;
  }

  private pageView(page: number): PageView | null {
    return this.pageViews[page - 1] ?? null;
  }

  private refreshLayoutMetrics(): void {
    const rowGap = Number.parseFloat(window.getComputedStyle(this.elements.pageStack).rowGap);
    this.pageGap = Number.isFinite(rowGap) ? rowGap : 0;
  }

  private visibleViewportHeight(): number {
    return this.elements.readerScroller.clientHeight;
  }

  private calculateFitScale(size: PageSize): number {
    const availableWidth = Math.max(this.elements.readerScroller.clientWidth - PAGE_FIT_GUTTER, 220);
    const availableHeight = Math.max(this.visibleViewportHeight() - PAGE_FIT_GUTTER, 240);
    return Math.min(availableWidth / size.width, availableHeight / size.height, 1.45);
  }

  private updatePageGeometry(): void {
    const scale = this.state.fitScale * this.state.zoom;
    for (const view of this.pageViews) {
      view.width = Math.max(1, Math.floor(view.size.width * scale));
      view.height = Math.max(1, Math.floor(view.size.height * scale));
      view.frame.style.width = `${view.width}px`;
      view.frame.style.height = `${view.height}px`;
    }
    this.updatePageTailSpacing();
  }

  private updatePageTailSpacing(): void {
    const last = this.pageViews[this.pageViews.length - 1];
    this.elements.pageStack.style.paddingBottom = last
      ? `${trailingPageSpace(this.visibleViewportHeight(), last.height, this.pageGap)}px`
      : "";
  }

  private refreshPageSpans(): void {
    const scroller = this.elements.readerScroller;
    if (this.pageViews.length === 0) {
      this.pageSpans = [];
      return;
    }
    const scrollerRect = scroller.getBoundingClientRect();
    this.pageSpans = this.pageViews.map((view) => {
      const rect = view.frame.getBoundingClientRect();
      return {
        page: view.number,
        top: rect.top - scrollerRect.top + scroller.scrollTop,
        height: view.height,
        left: rect.left - scrollerRect.left + scroller.scrollLeft,
        width: view.width,
      };
    });
  }

  private captureScrollAnchor(): ScrollAnchor | null {
    if (this.pageSpans.length === 0) return null;
    const scroller = this.elements.readerScroller;
    const readingLine = scroller.scrollTop;
    const span = pageAtPosition(readingLine, this.pageSpans) ?? this.pageSpans[0]!;
    return {
      page: span.page,
      topOffset: Math.min(readingLine - span.top, span.height),
      leftOffset: Math.min(scroller.scrollLeft - span.left, span.width),
      width: span.width,
      height: span.height,
    };
  }

  private restoreScrollAnchor(anchor: ScrollAnchor): void {
    const span = this.pageSpans.find((candidate) => candidate.page === anchor.page);
    if (!span) return;
    const topOffset = anchor.topOffset >= 0
      ? rescaledScrollOffset(anchor.topOffset, anchor.height, span.height)
      : anchor.topOffset;
    const leftOffset = anchor.leftOffset >= 0
      ? rescaledScrollOffset(anchor.leftOffset, anchor.width, span.width)
      : anchor.leftOffset;
    this.elements.readerScroller.scrollTo({
      top: Math.max(0, span.top + topOffset),
      left: Math.max(0, span.left + leftOffset),
    });
  }

  private relayoutPages(apply: () => void): void {
    const anchor = this.captureScrollAnchor();
    this.invalidatePageLayout();
    apply();
    this.updatePageGeometry();
    this.refreshPageSpans();
    if (anchor) this.restoreScrollAnchor(anchor);
    if (!this.loadingInitialPage) this.updateControls();
    this.syncViewport();
  }

  private redrawPages(): void {
    const anchor = this.captureScrollAnchor();
    this.invalidatePageLayout();
    if (anchor) this.restoreScrollAnchor(anchor);
    this.syncViewport();
  }

  private invalidatePageLayout(): void {
    this.state.layoutVersion += 1;
    this.pageRenderQueue = [];
    this.desiredPageRenders.clear();
    for (const view of this.pageViews) this.unrenderPage(view);
  }

  private cancelPageRender(view: PageView): void {
    if (view.state !== "rendering") return;
    view.renderToken += 1;
    view.renderTask?.cancel();
    view.pendingTextLayer?.cancel();
    view.pendingAnnotationLayer?.destroy();
    view.renderTask = null;
    view.pendingTextLayer = null;
    view.pendingAnnotationLayer = null;
    view.state = "idle";
    view.frame.classList.remove("is-rendering");
  }

  private unrenderPage(view: PageView): void {
    // Read before the layers are torn down: PDF.js empties a cancelled text layer.
    const keptPath = view.surface && this.activationTarget
      ? activationPath<Element>(view.surface, this.activationTarget)
      : null;
    this.cancelPageRender(view);
    view.renderToken += 1;
    view.renderTask?.cancel();
    view.pendingTextLayer?.cancel();
    view.pendingAnnotationLayer?.destroy();
    view.textLayer?.cancel();
    view.annotationLayer?.destroy();
    if (view.surface) this.releaseSurface(view.surface, keptPath);
    view.surface = null;
    view.textLayer = null;
    view.annotationLayer = null;
    view.pendingTextLayer = null;
    view.pendingAnnotationLayer = null;
    view.renderTask = null;
    view.state = "idle";
    view.placeholder.hidden = false;
    view.placeholder.textContent = `Page ${view.number}`;
    view.frame.classList.remove("is-rendering", "is-error");
  }

  /**
   * Take a page's rendered content out of the document. A scrolling extension
   * such as Vimium scrolls the nearest scrollable ancestor of the last clicked
   * node and never looks for another target once that node is detached, so the
   * clicked node stays in its page frame as an empty, inert shell.
   */
  private releaseSurface(surface: HTMLElement, keptPath: readonly Element[] | null): void {
    if (!keptPath) {
      surface.remove();
      return;
    }
    keepOnlyActivationPath(keptPath);
    surface.classList.add("is-released");
    // The frame may be laid out at another size before the shell is dropped.
    surface.style.width = "";
    surface.style.height = "";
    if (this.releasedShell !== surface) this.releasedShell?.remove();
    this.releasedShell = surface;
  }

  /** Follow the learner's latest click; a shell kept for an earlier one is no longer needed. */
  private noteActivation(target: EventTarget | null): void {
    this.activationTarget = target instanceof Element ? target : null;
    if (this.releasedShell && !(target instanceof Node && this.releasedShell.contains(target))) {
      this.releasedShell.remove();
      this.releasedShell = null;
    }
  }

  private async renderPage(
    view: PageView,
    pdf: PDFDocumentProxy,
    layoutVersion: number,
  ): Promise<void> {
    if (view.state !== "idle") return;
    // Main-page work takes priority over a thumbnail that happens to be drawing.
    this.thumbnailRenderTask?.cancel();
    const token = ++view.renderToken;
    view.state = "rendering";
    view.frame.classList.add("is-rendering");
    let renderTask: RenderTask | null = null;
    let textLayer: TextLayerBuilder | null = null;
    let annotationLayer: AnnotationLayer | null = null;
    let committed = false;

    try {
      const page = await pdf.getPage(view.number);
      if (token !== view.renderToken || layoutVersion !== this.state.layoutVersion || pdf !== this.state.document) return;
      const scale = this.state.fitScale * this.state.zoom;
      const viewport = page.getViewport({ scale });
      const deviceScale = Math.min(window.devicePixelRatio || 1, 2);
      const width = view.width;
      const height = view.height;

      const canvas = document.createElement("canvas");
      canvas.className = "pdf-canvas";
      canvas.width = Math.floor(viewport.width * deviceScale);
      canvas.height = Math.floor(viewport.height * deviceScale);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      canvas.setAttribute("aria-label", `PDF page ${view.number}`);

      const annotationCanvasMap = new Map<string, HTMLCanvasElement>();
      renderTask = page.render({
        canvas,
        viewport,
        annotationMode: AnnotationMode.ENABLE_FORMS,
        annotationCanvasMap,
        optionalContentConfigPromise: this.state.optionalContentConfigPromise ?? undefined,
        transform: deviceScale === 1 ? undefined : [deviceScale, 0, 0, deviceScale, 0, 0],
        background: "rgb(255, 255, 255)",
      });
      view.renderTask = renderTask;

      // Build every layer away from the visible page, then commit them together.
      // The placeholder stays visible until the canvas, text, and annotations are ready.
      textLayer = new TextLayerBuilder({ pdfPage: page });
      textLayer.div.classList.add("textLayer");
      textLayer.div.tabIndex = 0;
      textLayer.div.style.width = `${width}px`;
      textLayer.div.style.height = `${height}px`;
      textLayer.div.style.setProperty("--total-scale-factor", String(scale));
      textLayer.div.setAttribute("aria-label", `Selectable text on page ${view.number}`);
      view.pendingTextLayer = textLayer;
      const textLayerPromise = textLayer.render({ viewport, images: undefined as never });
      const annotationsPromise = page.getAnnotations({ intent: "display" });
      await Promise.all([renderTask.promise, textLayerPromise]);
      if (token !== view.renderToken || layoutVersion !== this.state.layoutVersion || pdf !== this.state.document) return;

      const [annotations, optionalContentConfig] = await Promise.all([
        annotationsPromise,
        this.state.optionalContentConfigPromise,
      ]);
      if (token !== view.renderToken || layoutVersion !== this.state.layoutVersion || pdf !== this.state.document) return;
      const annotationViewport = viewport.clone({ dontFlip: true });
      const annotationLayerElement = document.createElement("div");
      annotationLayerElement.className = "annotationLayer";
      annotationLayerElement.setAttribute("aria-label", `PDF links and annotations on page ${view.number}`);
      annotationLayer = new AnnotationLayer({
        div: annotationLayerElement,
        accessibilityManager: null,
        annotationEditorUIManager: null,
        page,
        viewport: annotationViewport,
        structTreeLayer: null,
        commentManager: null,
        linkService: this.linkService,
        annotationStorage: pdf.annotationStorage,
        annotationCanvasMap,
      });
      view.pendingAnnotationLayer = annotationLayer;
      await annotationLayer.render({
        viewport: annotationViewport,
        div: annotationLayerElement,
        annotations,
        page,
        linkService: this.linkService as never,
        downloadManager: this.downloadManager as never,
        annotationStorage: pdf.annotationStorage,
        imageResourcesPath: "/assets/images/",
        renderForms: true,
        enableScripting: false,
        hasJSActions: false,
        fieldObjects: null,
        annotationCanvasMap,
        optionalContentConfig: optionalContentConfig ?? undefined,
      });
      if (token !== view.renderToken || layoutVersion !== this.state.layoutVersion || pdf !== this.state.document) return;

      const surface = document.createElement("div");
      surface.className = "page-surface";
      surface.style.width = `${width}px`;
      surface.style.height = `${height}px`;
      surface.style.setProperty("--total-scale-factor", String(scale));
      surface.style.setProperty("--scale-round-x", "1px");
      surface.style.setProperty("--scale-round-y", "1px");
      surface.append(canvas, textLayer.div, annotationLayerElement);

      view.surface?.remove();
      view.frame.append(surface);
      view.surface = surface;
      view.textLayer = textLayer;
      view.annotationLayer = annotationLayer;
      view.pendingTextLayer = null;
      view.pendingAnnotationLayer = null;
      view.renderTask = null;
      view.placeholder.hidden = true;
      view.frame.classList.remove("is-error");
      view.state = "rendered";
      committed = true;
    } catch (error) {
      if (isRenderingCancelled(error)) return;
      if (token === view.renderToken && layoutVersion === this.state.layoutVersion && pdf === this.state.document) {
        view.state = "failed";
        view.placeholder.hidden = false;
        view.placeholder.textContent = `Page ${view.number} could not be rendered.`;
        view.frame.classList.add("is-error");
        view.frame.classList.remove("is-rendering");
        this.callbacks.onToast(`Page ${view.number} could not be rendered.`);
      }
    } finally {
      if (!committed) {
        textLayer?.cancel();
        annotationLayer?.destroy();
        renderTask?.cancel();
      }
      if (view.renderTask === renderTask) view.renderTask = null;
      if (view.pendingTextLayer === textLayer) view.pendingTextLayer = null;
      if (view.pendingAnnotationLayer === annotationLayer) view.pendingAnnotationLayer = null;
      if (view.state === "rendering" && token === view.renderToken) {
        view.state = "idle";
        view.frame.classList.remove("is-rendering");
      }
    }
  }

  private scrollToPageTop(page: number): void {
    const span = this.pageSpans.find((candidate) => candidate.page === page);
    if (!span) return;
    this.elements.readerScroller.scrollTo({
      top: Math.max(0, span.top - this.pageGap),
      left: 0,
    });
  }

  private setCurrentPage(page: number): void {
    if (page === this.state.page) return;
    this.state.page = page;
    this.updateControls();
    this.callbacks.onPageShown?.(page);
  }

  private syncViewport(): void {
    if (!this.state.document || this.pageSpans.length === 0 || this.loadingInitialPage) return;
    const scroller = this.elements.readerScroller;
    const current = pageAtPosition(scroller.scrollTop, this.pageSpans);
    if (current) this.setCurrentPage(current.page);
    this.syncPageRenderWindow();
  }

  private syncPageRenderWindow(): void {
    if (!this.state.document || this.pageSpans.length === 0) return;
    const scroller = this.elements.readerScroller;
    const viewportHeight = this.visibleViewportHeight();
    const viewportTop = scroller.scrollTop;
    const renderMargin = Math.max(viewportHeight, 1) * PAGE_RENDER_PREFETCH_VIEWPORTS;
    const keepMargin = Math.max(viewportHeight, 1) * PAGE_RENDER_KEEP_VIEWPORTS;
    const renderTop = viewportTop - renderMargin;
    const renderBottom = viewportTop + viewportHeight + renderMargin;
    const keepTop = viewportTop - keepMargin;
    const keepBottom = viewportTop + viewportHeight + keepMargin;

    const desired = this.pageViews.filter((view) => {
      const span = this.pageSpans[view.number - 1];
      return span !== undefined && span.top + span.height > renderTop && span.top < renderBottom;
    });
    this.desiredPageRenders = new Set(desired);
    for (const view of this.pageViews) {
      const span = this.pageSpans[view.number - 1];
      const kept = span !== undefined && span.top + span.height > keepTop && span.top < keepBottom;
      if (!kept) {
        if (view.state !== "idle") this.unrenderPage(view);
      } else if (view.state === "rendering" && !this.desiredPageRenders.has(view)) {
        this.cancelPageRender(view);
      }
    }

    this.pageRenderQueue = desired
      .filter((view) => view.state === "idle")
      .sort((left, right) => (
        Math.abs(left.number - this.state.page) - Math.abs(right.number - this.state.page)
        || left.number - right.number
      ));
    if (this.pageRenderQueue.length > 0) this.startPageRenderWorker();
  }

  private startPageRenderWorker(): void {
    if (this.pageRenderWorker || !this.state.document) return;
    const pdf = this.state.document;
    const worker = (async () => {
      while (this.state.document === pdf) {
        const view = this.pageRenderQueue.shift();
        if (!view) return;
        if (!this.desiredPageRenders.has(view) || view.state !== "idle") continue;
        await this.renderPage(view, pdf, this.state.layoutVersion);
      }
    })();
    this.pageRenderWorker = worker;
    const finish = (): void => {
      if (this.pageRenderWorker !== worker) return;
      this.pageRenderWorker = null;
      if (this.pageRenderQueue.length > 0 && this.state.document) this.startPageRenderWorker();
    };
    void worker.then(finish, (error) => {
      console.error(error);
      finish();
    });
  }

  private setLoading(message: string): void {
    this.elements.loadingDetail.textContent = message;
    this.elements.readerLoading.hidden = false;
    this.elements.readerError.hidden = true;
  }

  private hideLoading(): void {
    this.elements.readerLoading.hidden = true;
  }

  private setControlsLoading(): void {
    const { elements } = this;
    elements.pageInput.disabled = true;
    elements.zoomOut.disabled = true;
    elements.zoomIn.disabled = true;
    elements.fitButton.disabled = true;
    elements.pageInput.value = "1";
    elements.pageCount.textContent = "—";
    elements.progressLabel.textContent = "0% read";
  }

  private showError(error: unknown): void {
    this.loadingInitialPage = false;
    this.elements.errorMessage.textContent = pdfOpenErrorMessage(error);
    this.elements.readerLoading.hidden = true;
    this.elements.pageStack.hidden = true;
    this.elements.readerError.hidden = false;
    // A document that never opened has no pages to list, so its rail would sit empty beside the message.
    if (!this.state.document) this.setSidebarOpen(false);
  }

  private destinationLocation(destination: readonly unknown[]): PdfDestinationLocation | null {
    const kind = destination[1] as PdfDestinationKind | undefined;
    switch (kind?.name) {
      case "XYZ":
        return {
          x: typeof destination[2] === "number" ? destination[2] : 0,
          y: typeof destination[3] === "number" ? destination[3] : null,
        };
      case "FitH":
      case "FitBH":
        return {
          x: 0,
          y: typeof destination[2] === "number" ? destination[2] : null,
        };
      case "FitV":
      case "FitBV":
        return {
          x: typeof destination[2] === "number" ? destination[2] : 0,
          y: null,
        };
      case "FitR":
        return {
          x: typeof destination[2] === "number" ? destination[2] : 0,
          y: typeof destination[5] === "number" ? destination[5] : null,
        };
      default:
        return null;
    }
  }

  private async waitForThumbnailOpportunity(pdf: PDFDocumentProxy): Promise<boolean> {
    while ((this.pageRenderWorker !== null || this.loadingInitialPage) && this.state.document === pdf) {
      await new Promise<void>((resolve) => window.setTimeout(resolve, 32));
    }
    if (this.state.document !== pdf) return false;
    await new Promise<void>((resolve) => {
      if (typeof window.requestIdleCallback === "function") {
        window.requestIdleCallback(() => resolve(), { timeout: 300 });
      } else {
        window.setTimeout(resolve, 32);
      }
    });
    return this.pageRenderWorker === null
      && !this.loadingInitialPage
      && this.state.document === pdf;
  }

  /**
   * Build the page rail with a placeholder per page and draw a thumbnail only
   * once it nears the visible part of the rail, so a long document costs what
   * the reader actually looks at rather than one canvas render per page.
   */
  private async renderThumbnails(pdf: PDFDocumentProxy): Promise<void> {
    const density = Math.min(window.devicePixelRatio || 1, 2);
    const fallbackSize = this.state.pageSizes[0] ?? DEFAULT_PAGE_SIZE;
    const fallbackWidth = Math.floor(THUMBNAIL_WIDTH * density);
    const fallbackHeight = Math.floor(fallbackWidth * fallbackSize.height / fallbackSize.width);
    if (this.state.document !== pdf) return;

    const fragment = document.createDocumentFragment();
    const buttons: HTMLButtonElement[] = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const size = this.state.pageSizes[pageNumber - 1] ?? fallbackSize;
      const width = Math.floor(THUMBNAIL_WIDTH * density);
      const height = Math.floor(width * size.height / size.width);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "thumbnail-item";
      button.dataset.page = String(pageNumber);
      button.setAttribute("aria-label", `Go to page ${pageNumber}`);
      const number = document.createElement("span");
      number.className = "thumbnail-number";
      number.textContent = String(pageNumber).padStart(2, "0");
      const wrapper = document.createElement("span");
      wrapper.className = "thumbnail-canvas-wrap";
      const canvas = document.createElement("canvas");
      canvas.width = Number.isFinite(width) ? width : fallbackWidth;
      canvas.height = Number.isFinite(height) ? height : fallbackHeight;
      wrapper.append(canvas);
      button.append(number, wrapper);
      buttons.push(button);
      fragment.append(button);
    }
    this.elements.thumbnailList.replaceChildren(fragment);

    if (typeof IntersectionObserver === "function") {
      this.thumbnailObserver = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          const button = entry.target as HTMLButtonElement;
          if (entry.isIntersecting) this.pendingThumbnails.add(button);
          // Scrolled past before its turn came: drop it rather than draw what is no longer near.
          else this.pendingThumbnails.delete(button);
        }
        this.drawPendingThumbnails(pdf);
      }, { root: this.elements.thumbnailList, rootMargin: THUMBNAIL_PRELOAD_MARGIN });
      for (const button of buttons) this.thumbnailObserver.observe(button);
    } else {
      for (const button of buttons) this.pendingThumbnails.add(button);
      this.drawPendingThumbnails(pdf);
    }
    this.updateActiveThumbnail();
  }

  /** Draw queued thumbnails one at a time, always yielding to main-page rendering. */
  private drawPendingThumbnails(pdf: PDFDocumentProxy): void {
    if (this.thumbnailWorker || this.state.document !== pdf) return;
    const worker = (async () => {
      while (this.state.document === pdf) {
        const button = this.pendingThumbnails.values().next().value;
        if (!button) return;
        if (!await this.waitForThumbnailOpportunity(pdf) || !this.pendingThumbnails.has(button)) continue;
        if (await this.drawThumbnail(pdf, button) === "interrupted") continue;
        this.pendingThumbnails.delete(button);
        this.thumbnailObserver?.unobserve(button);
      }
    })();
    this.thumbnailWorker = worker;
    void worker.finally(() => {
      if (this.thumbnailWorker !== worker) return;
      this.thumbnailWorker = null;
      if (this.pendingThumbnails.size > 0) this.drawPendingThumbnails(pdf);
    });
  }

  /**
   * The viewport a thumbnail is drawn through. Its canvas holds as many pixels as the
   * rail slot covers on this display, up to the density the main page uses, so a
   * thumbnail is not a stretched low-resolution image on a high-density screen.
   */
  private thumbnailViewport(page: PDFPageProxy): ReturnType<PDFPageProxy["getViewport"]> {
    const density = Math.min(window.devicePixelRatio || 1, 2);
    return page.getViewport({ scale: (THUMBNAIL_WIDTH * density) / page.getViewport({ scale: 1 }).width });
  }

  private async drawThumbnail(
    pdf: PDFDocumentProxy,
    button: HTMLButtonElement,
  ): Promise<"drawn" | "interrupted" | "failed"> {
    const thumbnail = button.querySelector("canvas");
    if (!thumbnail) return "failed";
    try {
      const page = await pdf.getPage(Number(button.dataset.page));
      if (this.pageRenderWorker !== null || this.loadingInitialPage || this.state.document !== pdf) return "interrupted";
      const viewport = this.thumbnailViewport(page);
      thumbnail.width = Math.floor(viewport.width);
      thumbnail.height = Math.floor(viewport.height);
      const renderTask = page.render({ canvas: thumbnail, viewport });
      this.thumbnailRenderTask = renderTask;
      await renderTask.promise;
      return "drawn";
    } catch (error) {
      // The main page cancels thumbnail work to take priority; that thumbnail is simply tried again.
      return isRenderingCancelled(error) ? "interrupted" : "failed";
    } finally {
      this.thumbnailRenderTask = null;
    }
  }

  private cancelCurrentWork(): void {
    this.loadVersion += 1;
    this.state.layoutVersion += 1;
    this.loadingInitialPage = false;
    this.pageRenderQueue = [];
    this.desiredPageRenders.clear();
    if (this.scrollFrame !== null) {
      window.cancelAnimationFrame(this.scrollFrame);
      this.scrollFrame = null;
    }
    for (const view of this.pageViews) this.unrenderPage(view);
    this.pageViews = [];
    this.pageSpans = [];
    this.elements.pageStack.replaceChildren();
    this.elements.pageStack.hidden = true;
    this.thumbnailRenderTask?.cancel();
    this.thumbnailObserver?.disconnect();
    this.thumbnailObserver = null;
    this.pendingThumbnails.clear();
    // A worker still winding down for the previous document must not hold up the next one.
    this.thumbnailWorker = null;
    this.thumbnailRenderTask = null;
    const loadingTask = this.state.loadingTask;
    this.linkService.setDocument(null);
    this.state.document = null;
    this.state.loadingTask = null;
    this.state.pageSizes = [];
    this.state.optionalContentConfigPromise = null;
    this.state.filename = "";
    void loadingTask?.destroy();
  }

  private updateControls(): void {
    const { elements } = this;
    elements.pageInput.disabled = false;
    elements.fitButton.disabled = false;
    elements.pageInput.value = String(this.state.page);
    elements.zoomOut.disabled = this.state.zoom <= MIN_ZOOM;
    elements.zoomIn.disabled = this.state.zoom >= MAX_ZOOM;
    elements.zoomValue.textContent = zoomLabel(this.state.zoom);
    const progress = readingProgress(this.state.page, this.pageCount);
    elements.progressLabel.textContent = `${progress}% read`;
    this.updateActiveThumbnail();
  }

  private updateActiveThumbnail(): void {
    const previous = this.elements.thumbnailList.querySelector(".thumbnail-item.is-active");
    previous?.classList.remove("is-active");
    const active = this.elements.thumbnailList.querySelector<HTMLButtonElement>(`[data-page="${this.state.page}"]`);
    active?.classList.add("is-active");
    active?.scrollIntoView({ block: "nearest" });
  }
}
