import { PDFWorker, getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

import { coverScale } from "../lib/covers.ts";
import type { SessionSummary } from "../lib/sessions.ts";
import { PDF_ASSET_OPTIONS } from "./pdf-assets.ts";
import type { CoverPainter } from "./session-covers.ts";
import { saveSessionCover, sessionDocumentUrl } from "./session-history.ts";

/**
 * Draw a stored session's first page into the cover box as a PNG. The document
 * is read through range requests, so a long PDF costs the parts page one needs
 * rather than a download of the whole file.
 */
async function drawSessionCover(session: SessionSummary, worker: PDFWorker): Promise<Blob> {
  const loadingTask = getDocument({
    url: sessionDocumentUrl(session),
    worker,
    disableAutoFetch: true,
    disableStream: true,
    ...PDF_ASSET_OPTIONS,
  });
  try {
    const pdf = await loadingTask.promise;
    const page = await pdf.getPage(1);
    const size = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: coverScale(size.width, size.height) });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    await page.render({ canvas, viewport }).promise;
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((image) => image ? resolve(image) : reject(new Error("The cover could not be encoded.")), "image/png");
    });
  } finally {
    await loadingTask.destroy();
  }
}

/**
 * Paints covers on a PDF.js worker of its own, so the open document's worker
 * is never shared, and ends that worker whenever the queue runs dry.
 */
export class PdfCoverPainter implements CoverPainter {
  private worker: PDFWorker | null = null;

  public async paint(session: SessionSummary): Promise<void> {
    this.worker ??= new PDFWorker();
    await saveSessionCover(session, await drawSessionCover(session, this.worker));
  }

  public release(): void {
    this.worker?.destroy();
    this.worker = null;
  }
}
