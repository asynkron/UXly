#!/usr/bin/env node

import { createServer } from "node:http";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join, normalize, resolve } from "node:path";
import process from "node:process";
import { CdpClient, evaluate, findChromium, launchChromium, waitForProcessExit } from "../lib/cdp.mjs";

const repoRoot = resolve(new URL("..", import.meta.url).pathname);

function startStaticServer() {
  const mimeTypes = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".png": "image/png",
  };
  const server = createServer(async (request, response) => {
    try {
      const pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
      const filePath = normalize(join(repoRoot, pathname === "/" ? "test-patterns.html" : pathname));
      if (!filePath.startsWith(repoRoot + "/")) throw new Error("Path escapes repository root");
      if (!(await stat(filePath)).isFile()) throw new Error("Not a file");
      response.writeHead(200, { "content-type": mimeTypes[extname(filePath)] || "application/octet-stream" });
      response.end(await readFile(filePath));
    } catch {
      response.writeHead(404).end("Not found");
    }
  });
  return new Promise((resolvePromise, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      resolvePromise({ server, port: server.address().port });
    });
  });
}

async function waitForAnalysis(cdp, sessionId) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (await evaluate(cdp, sessionId, "document.readyState === 'complete' && !!window.uxlyResult")) return;
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 50));
  }
  throw new Error("Timed out waiting for UXly analysis");
}

async function verifyExtensionLoaded(cdp, sessionId, expectedManifest) {
  await cdp.send("Page.navigate", { url: "chrome://extensions" }, sessionId);
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const extension = await evaluate(cdp, sessionId, `(() => {
      const manager = document.querySelector("extensions-manager");
      const list = manager?.shadowRoot?.querySelector("extensions-item-list");
      const items = list?.shadowRoot?.querySelectorAll("extensions-item") || [];
      return [...items].map(item => item.data).find(data => data?.name?.startsWith("UXly")) || null;
    })()`);
    if (extension) {
      const activeDisableReason = Object.values(extension.disableReasons || {}).some(Boolean);
      if (expectedManifest.manifest_version !== 3 ||
          extension.version !== expectedManifest.version || extension.location !== "UNPACKED" ||
          extension.state !== "ENABLED" || extension.path !== repoRoot ||
          extension.manifestErrors?.length > 0 || activeDisableReason) {
        throw new Error(`Unexpected loaded UXly manifest: ${JSON.stringify(extension)}`);
      }
      return extension;
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 50));
  }
  const diagnostics = await evaluate(cdp, sessionId, `(() => {
    const manager = document.querySelector("extensions-manager");
    const list = manager?.shadowRoot?.querySelector("extensions-item-list");
    return {
      manager: !!manager,
      list: !!list,
      names: [...(list?.shadowRoot?.querySelectorAll("extensions-item") || [])].map(item => item.data?.name),
      managerChildren: [...(manager?.shadowRoot?.children || [])].map(child => child.tagName),
    };
  })()`);
  throw new Error(`Chrome did not load UXly as an unpacked extension: ${JSON.stringify(diagnostics)}`);
}

async function refineWithScreenshots(cdp, sessionId) {
  const normal = await cdp.send("Page.captureScreenshot", { format: "png", fromSurface: true }, sessionId);
  let clean;
  let blackMask;
  let whiteMask;
  try {
    await evaluate(cdp, sessionId,
      'window.uxlySetTextCaptureMode("clean"); new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))',
      true
    );
    clean = await cdp.send("Page.captureScreenshot", { format: "png", fromSurface: true }, sessionId);

    await evaluate(cdp, sessionId,
      'window.uxlySetTextCaptureMode("black"); new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))',
      true
    );
    blackMask = await cdp.send("Page.captureScreenshot", { format: "png", fromSurface: true }, sessionId);

    await evaluate(cdp, sessionId,
      'window.uxlySetTextCaptureMode("white"); new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))',
      true
    );
    whiteMask = await cdp.send("Page.captureScreenshot", { format: "png", fromSurface: true }, sessionId);
  } finally {
    await evaluate(cdp, sessionId, "window.uxlyRestoreText()");
  }

  const normalUrl = `data:image/png;base64,${normal.data}`;
  const cleanUrl = `data:image/png;base64,${clean.data}`;
  const blackMaskUrl = `data:image/png;base64,${blackMask.data}`;
  const whiteMaskUrl = `data:image/png;base64,${whiteMask.data}`;
  await evaluate(cdp, sessionId,
    `window.uxlyRefineWithScreenshots(${JSON.stringify(normalUrl)}, ${JSON.stringify(cleanUrl)}, ${JSON.stringify(blackMaskUrl)}, ${JSON.stringify(whiteMaskUrl)}).then(() => true)`,
    true
  );
}

async function run() {
  const chromePath = await findChromium();
  const manifest = JSON.parse(await readFile(join(repoRoot, "manifest.json"), "utf8"));
  const { server, port } = await startStaticServer();
  const profileDirectory = await mkdtemp(join(tmpdir(), "uxly-chrome-"));
  let chrome;

  try {
    const launched = await launchChromium({
      executable: chromePath,
      profileDirectory,
      width: 1000,
      height: 800,
      extraArgs: [
        `--disable-extensions-except=${repoRoot}`,
        `--load-extension=${repoRoot}`,
      ],
    });
    chrome = launched.process;
    const cdp = new CdpClient(launched.webSocketUrl);
    await cdp.ready();

    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    await cdp.send("Page.enable", {}, sessionId);
    await cdp.send("Runtime.enable", {}, sessionId);
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1000,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false,
    }, sessionId);

    const loadedExtension = await verifyExtensionLoaded(cdp, sessionId, manifest);
    console.log(`PASS extension-load — ${loadedExtension.name} ${loadedExtension.version}`);

    const baseUrl = `http://127.0.0.1:${port}/test-patterns.html`;
    await cdp.send("Page.navigate", { url: `${baseUrl}?case=tokens` }, sessionId);
    await waitForAnalysis(cdp, sessionId);
    const cases = await evaluate(cdp, sessionId, "window.UXLY_DEMO_CASES");

    const failures = [];
    const pageLevelDemoWarnings = new Set(["surface-step-consistency", "surface-hue-drift"]);
    for (const definition of cases) {
      await cdp.send("Page.navigate", { url: `${baseUrl}?case=${encodeURIComponent(definition.id)}` }, sessionId);
      await waitForAnalysis(cdp, sessionId);

      const screenshotCase = definition.id === "bad-33" || definition.id === "bad-36" || definition.id === "good-layers";
      if (screenshotCase) {
        await refineWithScreenshots(cdp, sessionId);
      }

      const actual = await evaluate(cdp, sessionId, `(() => {
        const result = window.uxlyResult;
        return {
          categories: [...new Set(result.findings.map(finding => finding.category))],
          contrastMethod: result.contrastMethod,
          contrastCoverage: result.contrastCoverage,
          findings: result.findings.map(finding => ({ severity: finding.severity, category: finding.category, message: finding.message })),
        };
      })()`);

      const missing = definition.allOf.filter((category) => !actual.categories.includes(category));
      const unexpected = definition.noneOf.filter((category) => actual.categories.includes(category));
      const goodProblems = definition.kind === "good"
        ? actual.findings.filter((finding) =>
          finding.severity !== "info" && !pageLevelDemoWarnings.has(finding.category)
        )
        : [];
      const screenshotProblem = screenshotCase && (
        actual.contrastMethod !== "masked-pixel-visible-viewport" ||
        !actual.contrastCoverage || actual.contrastCoverage.maskedElements < 1
      );
      const passed = missing.length === 0 && unexpected.length === 0 && goodProblems.length === 0 && !screenshotProblem;
      const details = [
        missing.length ? `missing: ${missing.join(", ")}` : "",
        unexpected.length ? `unexpected: ${unexpected.join(", ")}` : "",
        goodProblems.length ? `other problems: ${[...new Set(goodProblems.map((finding) => finding.category))].join(", ")}` : "",
        screenshotProblem ? "masked pixel sampling was not used" : "",
      ].filter(Boolean).join("; ");
      console.log(`${passed ? "PASS" : "FAIL"} ${definition.id}${details ? ` — ${details}` : ""}`);
      if (!passed) failures.push({ definition, actual, missing, unexpected, goodProblems, screenshotProblem });
    }

    console.log(`\n${cases.length - failures.length}/${cases.length} demo contracts passed.`);
    if (failures.length > 0) {
      for (const failure of failures) {
        console.log(`\n${failure.definition.id} actual categories: ${failure.actual.categories.join(", ") || "none"}`);
        for (const finding of failure.actual.findings) console.log(`  ${finding.category}: ${finding.message}`);
      }
      process.exitCode = 1;
    }

    await cdp.send("Browser.close").catch(() => {});
    await waitForProcessExit(chrome);
  } finally {
    server.close();
    if (chrome && chrome.exitCode === null) chrome.kill("SIGTERM");
    await waitForProcessExit(chrome);
    await rm(profileDirectory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

await run();
