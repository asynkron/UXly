#!/usr/bin/env node

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join, normalize, resolve } from "node:path";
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
      if (!filePath.startsWith(`${repoRoot}/`)) throw new Error("Path escapes repository root");
      if (!(await stat(filePath)).isFile()) throw new Error("Not a file");
      response.writeHead(200, { "content-type": mimeTypes[extname(filePath)] || "application/octet-stream" });
      response.end(await readFile(filePath));
    } catch {
      response.writeHead(404).end("Not found");
    }
  });
  return new Promise((resolvePromise, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolvePromise({ server, port: server.address().port }));
  });
}

function runCli(argumentsList) {
  const child = spawn(process.execPath, [join(repoRoot, "bin", "uxly.mjs"), ...argumentsList], {
    cwd: repoRoot,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => { stdout += chunk; });
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  return new Promise((resolvePromise, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => resolvePromise({ code, stdout, stderr }));
  });
}

const help = await runCli(["--help"]);
assert.equal(help.code, 0);
assert.match(help.stdout, /uxly analyze/);
assert.equal(help.stderr, "");
console.log("PASS cli-help");

const invalid = await runCli(["analyze", "--not-a-real-option"]);
assert.equal(invalid.code, 2);
assert.equal(invalid.stdout, "");
assert.match(invalid.stderr, /Unknown option/);
console.log("PASS cli-usage-error");

const { server, port } = await startStaticServer();
try {
  const analyzed = await runCli([
    "analyze",
    `http://127.0.0.1:${port}/test-patterns.html?case=bad-36`,
    "--viewport", "1000x800",
    "--json",
    "--fail-on", "error",
  ]);
  assert.equal(analyzed.code, 1, analyzed.stderr);
  assert.equal(analyzed.stderr, "");
  const report = JSON.parse(analyzed.stdout);
  assert.equal(report.schemaVersion, "1.0");
  assert.equal(report.uxlyVersion, "1.1.0");
  assert.equal(report.execution.browserMode, "launched-chromium");
  assert.equal(report.contrastMethod, "masked-pixel-visible-viewport");
  assert.ok(report.contrastCoverage.maskedElements >= 1);
  assert.ok(report.findings.some((finding) => finding.category === "low-contrast"));
  console.log("PASS cli-analyze-json-and-threshold");

  const profileDirectory = await mkdtemp(join(tmpdir(), "uxly-cli-cdp-"));
  let launched;
  let cdp;
  try {
    launched = await launchChromium({
      executable: await findChromium(),
      profileDirectory,
      width: 1000,
      height: 800,
    });
    cdp = new CdpClient(launched.webSocketUrl);
    await cdp.ready();
    const existingTarget = await cdp.send("Target.createTarget", {
      url: `http://127.0.0.1:${port}/test-patterns.html?case=good-empty`,
    });

    const attached = await runCli([
      "analyze",
      "--cdp", launched.webSocketUrl,
      "--target", "case=good-empty",
      "--viewport", "1000x800",
      "--no-screenshots",
      "--json",
    ]);
    assert.equal(attached.code, 0, attached.stderr);
    assert.equal(attached.stderr, "");
    const attachedReport = JSON.parse(attached.stdout);
    assert.equal(attachedReport.execution.browserMode, "cdp");
    assert.equal(attachedReport.contrastMethod, "dom-composited");
    const inspection = await cdp.send("Target.attachToTarget", {
      targetId: existingTarget.targetId,
      flatten: true,
    });
    await cdp.send("Runtime.enable", {}, inspection.sessionId);
    assert.equal(await evaluate(cdp, inspection.sessionId,
      'document.querySelectorAll("[data-uxly-id]").length'), 0);
    console.log("PASS cli-existing-cdp-session");
  } finally {
    if (cdp) await cdp.send("Browser.close").catch(() => {});
    cdp?.close();
    await waitForProcessExit(launched?.process);
    if (launched?.process?.exitCode === null) launched.process.kill("SIGTERM");
    await rm(profileDirectory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
} finally {
  server.close();
}

console.log("4/4 CLI contracts passed.");
