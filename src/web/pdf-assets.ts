import { GlobalWorkerOptions } from "pdfjs-dist/legacy/build/pdf.mjs";

GlobalWorkerOptions.workerSrc = "/assets/pdf.worker.mjs";

/** Where PDF.js loads the character maps, color profiles, fonts, and decoders a document may need. */
export const PDF_ASSET_OPTIONS = {
  cMapPacked: true,
  cMapUrl: "/assets/cmaps/",
  iccUrl: "/assets/iccs/",
  useWorkerFetch: true,
  standardFontDataUrl: "/assets/standard_fonts/",
  wasmUrl: "/assets/wasm/",
} as const;
