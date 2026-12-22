import { join } from "node:path";
import { Worker } from "node:worker_threads";

export interface PageImage {
  /** base64 */
  jpeg: string;
  pageCount: number;
}

const TIMEOUT_MS = 30_000;

/** Draw one page of a PDF as an image. Nothing is written to disk. */
export function drawPage(file: string, page: number): Promise<PageImage> {
  return new Promise((resolve, reject) => {
    // bundled beside index.cjs by scripts/build.mjs
    const worker = new Worker(join(__dirname, "page-worker.cjs"), {
      workerData: { file, page },
    });
    const timer = setTimeout(() => {
      reject(new Error("That page took too long to draw"));
      void worker.terminate();
    }, TIMEOUT_MS);

    worker.once("message", (msg: PageImage | { error: string }) => {
      clearTimeout(timer);
      if ("error" in msg) reject(new Error(msg.error));
      else resolve(msg);
      void worker.terminate();
    });
    worker.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    // after a message this is a no-op: the promise is already settled
    worker.once("exit", () => {
      clearTimeout(timer);
      reject(new Error("The page could not be drawn"));
    });
  });
}
