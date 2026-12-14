// Parses assets on this machine. Used by the asset preprocessing worker, and
// by the remote sandbox on behalf of asset preprocessing workers configured
// with SANDBOX_REMOTE_URL.

import os from "os";
import { execa } from "execa";

import serverConfig from "@karakeep/shared/config";

import type { AssetJob, AssetProcessor, StepResult } from "./common";
import { runPdfParseSubprocess } from "../utils/pdfSubprocess";

// Renders the first page with poppler's pdftoppm, which only parses PDF. Don't
// switch to a renderer that sniffs the input and may hand it to Ghostscript
// (e.g. GraphicsMagick): a crawled "PDF" can be any file the remote server
// sends, and Ghostscript's PostScript interpreter has a history of -dSAFER
// escapes.
async function renderPdfScreenshot(
  { abortSignal }: AssetJob,
  pdf: Buffer,
): Promise<Buffer> {
  const { stdout } = await execa({
    input: pdf,
    encoding: "buffer",
    cancelSignal: abortSignal,
    // It parses an untrusted file and needs nothing from the environment.
    extendEnv: false,
    env: { PATH: process.env.PATH },
  })("pdftoppm", [
    "-png",
    "-f",
    "1",
    "-l",
    "1",
    "-singlefile",
    "-scale-to-x",
    "768",
    "-scale-to-y",
    "-1",
    // Read the PDF from stdin and write the image to stdout.
    "-",
  ]);
  if (stdout.length === 0) {
    throw new Error("pdftoppm didn't render the PDF's first page");
  }
  return Buffer.from(stdout);
}

/** Runs a step, catching its failure unless the job was aborted. */
async function step<T>(
  job: AssetJob,
  fn: () => Promise<T>,
): Promise<StepResult<T>> {
  try {
    return { ok: true, value: await fn() };
  } catch (e) {
    job.abortSignal.throwIfAborted();
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export const localAssetProcessor: AssetProcessor = {
  processPdf: async function* (job, pdf, steps) {
    if (steps.text) {
      yield {
        step: "text",
        result: await step(job, () =>
          runPdfParseSubprocess(pdf, job.jobId, job.abortSignal),
        ),
      };
    }
    if (steps.screenshot) {
      yield {
        step: "screenshot",
        result: await step(job, () => renderPdfScreenshot(job, pdf)),
      };
    }
  },

  readImageText: async ({ abortSignal }, image) => {
    if (serverConfig.ocr.langs.length == 1 && serverConfig.ocr.langs[0] == "") {
      return null;
    }
    const { createWorker } = await import("tesseract.js");
    const worker = await createWorker(serverConfig.ocr.langs, undefined, {
      cachePath: serverConfig.ocr.cacheDir ?? os.tmpdir(),
    });
    // OCR runs in a worker thread that keeps going after the job times out.
    // terminate() (in the finally) stops it at once, but then recognize()'s
    // promise never settles, so it's raced against the abort.
    let onAbort: () => void = () => undefined;
    const aborted = new Promise<never>((_, reject) => {
      onAbort = () =>
        reject(
          abortSignal.reason instanceof Error
            ? abortSignal.reason
            : new Error("Image OCR aborted"),
        );
      abortSignal.addEventListener("abort", onAbort, { once: true });
    });
    try {
      // The signal may have fired while the worker was starting up.
      abortSignal.throwIfAborted();
      const ret = await Promise.race([worker.recognize(image), aborted]);
      if (ret.data.confidence <= serverConfig.ocr.confidenceThreshold) {
        return null;
      }
      return ret.data.text;
    } finally {
      abortSignal.removeEventListener("abort", onAbort);
      await worker.terminate();
    }
  },
};
