import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { delay, evaluate } from "./cdp.mjs";

const rootDirectory = dirname(dirname(fileURLToPath(import.meta.url)));
let analyzerSource;

async function source() {
  analyzerSource ??= await readFile(join(rootDirectory, "content.js"), "utf8");
  return analyzerSource;
}

export async function waitForDocument(cdp, sessionId, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const readyState = await evaluate(cdp, sessionId, "document.readyState");
    if (readyState === "complete") return;
    await delay(50);
  }
  throw new Error(`Page did not finish loading within ${timeoutMs}ms`);
}

export async function settleDocument(cdp, sessionId, settleMs) {
  await evaluate(cdp, sessionId, `(() => {
    const fontsReady = document.fonts?.ready || Promise.resolve();
    return Promise.resolve(fontsReady).then(() => new Promise(resolve => {
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    }));
  })()`, true);
  if (settleMs > 0) await delay(settleMs);
}

async function injectAnalyzer(cdp, sessionId) {
  const content = await source();
  await evaluate(cdp, sessionId, `void ${content}\n//# sourceURL=uxly-content.js`);
  const resultExists = await evaluate(cdp, sessionId, "!!window.uxlyResult");
  if (!resultExists) throw new Error("UXly analyzer did not produce window.uxlyResult");
}

async function nextPaint(cdp, sessionId) {
  await evaluate(cdp, sessionId,
    "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
    true
  );
}

async function refineWithScreenshots(cdp, sessionId) {
  const normal = await cdp.send("Page.captureScreenshot", {
    format: "png",
    fromSurface: true,
    captureBeyondViewport: false,
  }, sessionId);

  let clean;
  let blackMask;
  let whiteMask;
  try {
    await evaluate(cdp, sessionId, 'window.uxlySetTextCaptureMode("clean")');
    await nextPaint(cdp, sessionId);
    clean = await cdp.send("Page.captureScreenshot", {
      format: "png",
      fromSurface: true,
      captureBeyondViewport: false,
    }, sessionId);

    await evaluate(cdp, sessionId, 'window.uxlySetTextCaptureMode("black")');
    await nextPaint(cdp, sessionId);
    blackMask = await cdp.send("Page.captureScreenshot", {
      format: "png",
      fromSurface: true,
      captureBeyondViewport: false,
    }, sessionId);

    await evaluate(cdp, sessionId, 'window.uxlySetTextCaptureMode("white")');
    await nextPaint(cdp, sessionId);
    whiteMask = await cdp.send("Page.captureScreenshot", {
      format: "png",
      fromSurface: true,
      captureBeyondViewport: false,
    }, sessionId);
  } finally {
    await evaluate(cdp, sessionId, "window.uxlyRestoreText()").catch(() => {});
  }

  await nextPaint(cdp, sessionId);
  const normalUrl = `data:image/png;base64,${normal.data}`;
  const cleanUrl = `data:image/png;base64,${clean.data}`;
  const blackMaskUrl = `data:image/png;base64,${blackMask.data}`;
  const whiteMaskUrl = `data:image/png;base64,${whiteMask.data}`;
  await evaluate(cdp, sessionId,
    `window.uxlyRefineWithScreenshots(${JSON.stringify(normalUrl)}, ${JSON.stringify(cleanUrl)}, ${JSON.stringify(blackMaskUrl)}, ${JSON.stringify(whiteMaskUrl)})`,
    true
  );
  return normal.data;
}

export async function analyzePage(cdp, sessionId, { screenshots = true, layoutFindings = [], onScreenshot } = {}) {
  try {
    await injectAnalyzer(cdp, sessionId);
    if (screenshots) {
      const png = await refineWithScreenshots(cdp, sessionId);
      onScreenshot?.(png);
    }
    if (layoutFindings.length) {
      await evaluate(cdp, sessionId, `window.uxlyAddLayoutFindings(${JSON.stringify(layoutFindings)})`);
    }
    const report = await evaluate(cdp, sessionId, "window.uxlyResult");
    if (!report || !Array.isArray(report.findings)) throw new Error("UXly returned an invalid report");
    return report;
  } finally {
    await evaluate(cdp, sessionId, "window.uxlyCleanup?.({ removeElementIds: true })").catch(() => {});
  }
}
