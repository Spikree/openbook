import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parentPort, workerData } from "node:worker_threads";

/**
 * Draws one PDF page and exits. A thread of its own because drawing blocks
 * for a few hundred milliseconds, which would stall the app's server.
 */

/** About the largest image the models look at without shrinking it. */
const LONG_EDGE = 1568;

// ESM packages: a constructed import() survives the CJS bundle (see claude.ts)
const importEsm = new Function("specifier", "return import(specifier)") as (
  specifier: string,
) => Promise<any>;

const { file, page: pageNumber } = workerData as { file: string; page: number };

async function draw() {
  const { createCanvas } = await importEsm("@napi-rs/canvas");
  const pdfjs = await importEsm("pdfjs-dist/legacy/build/pdf.mjs");
  // fonts and decoders that many PDFs rely on without embedding
  const assets = dirname(createRequire(__filename).resolve("pdfjs-dist/package.json"));

  const pdf = await pdfjs.getDocument({
    data: new Uint8Array(readFileSync(file)),
    cMapUrl: join(assets, "cmaps/"),
    cMapPacked: true,
    standardFontDataUrl: join(assets, "standard_fonts/"),
    wasmUrl: join(assets, "wasm/"),
    isEvalSupported: false,
    verbosity: 0,
  }).promise;

  const pageCount: number = pdf.numPages;
  if (pageNumber > pageCount) {
    throw new Error(
      `That PDF has ${pageCount} page${pageCount === 1 ? "" : "s"}, so there is no page ${pageNumber}`,
    );
  }

  const page = await pdf.getPage(pageNumber);
  const natural = page.getViewport({ scale: 1 });
  const scale = LONG_EDGE / Math.max(natural.width, natural.height);
  const viewport = page.getViewport({ scale });
  const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
  await page.render({ canvas, canvasContext: canvas.getContext("2d"), viewport }).promise;

  const jpeg: Buffer = await canvas.encode("jpeg", 85);
  return { jpeg: jpeg.toString("base64"), pageCount };
}

draw().then(
  (result) => parentPort!.postMessage(result),
  (err: Error) => parentPort!.postMessage({ error: err.message }),
);
