import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../bin/uxly.mjs", import.meta.url));
const directory = await mkdtemp(join(tmpdir(), "uxly-cli-extensions-"));
const page = join(directory, "checkout.html");

function analyze(...args) {
  return new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [cli, "analyze", page, "--json", ...args],
      { timeout: 180_000, maxBuffer: 2 * 1024 * 1024 }, (error, stdout, stderr) => {
        if (error && ![1, 2].includes(error.code)) return reject(error);
        resolve({ code: error?.code ?? 0, stdout, stderr });
      });
    child.stdin.end();
  });
}

try {
  await writeFile(page, `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
    <style>form { display:grid; gap:16px; max-width:280px }
      input,button { padding:12px } @media(max-width:600px){ button { display:none } }</style>
    <form id="checkout"><input name="first" aria-label="First name">
      <input name="last" aria-label="Last name"><button type="submit">Buy</button></form>`);

  for (const args of [["--responsive", "--viewport", "800x600"], ["--no-screenshots", "--review-command", "unused"]]) {
    const result = await analyze(...args);
    assert.equal(result.code, 2, result.stderr);
    assert.equal(result.stdout, "");
    for (const arg of args.filter(arg => arg.startsWith("--"))) assert.ok(result.stderr.includes(arg), result.stderr);
  }
  console.log("PASS cli incompatible viewport and review options");

  const scan = await analyze("--responsive", "--no-screenshots", "--fail-on", "warn");
  assert.equal(scan.code, 1, scan.stderr);
  const { viewportReports, score } = JSON.parse(scan.stdout);
  assert.deepEqual(viewportReports.map(r => r.viewport.width).sort((a, b) => a - b), [390, 768, 1440]);
  assert.equal(score, Math.min(...viewportReports.map(r => r.score)));
  for (const { viewport, findings } of viewportReports) {
    const missing = findings.filter(f => f.category === "responsive-missing-submit");
    assert.deepEqual(missing.map(f => f.severity), viewport.width === 390 ? ["warn"] : []);
  }
  console.log("PASS cli responsive missing submit and warning threshold");

  const reviewer = join(directory, "review fixture.mjs");
  await writeFile(reviewer, `#!/usr/bin/env node
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const { screenshotBase64, elements } = JSON.parse(readFileSync(0, "utf8"));
const png = Buffer.from(screenshotBase64, "base64");
assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [800, 600]);
const button = elements.find(e => e.tag === "button" && e.text === "Buy");
console.log(JSON.stringify({ observations: [{ message: "Check purchase wording", evidence: [button.id] }] }));
`, { mode: 0o700 });
  const reviewed = await analyze("--viewport", "800x600", "--review-command", reviewer);
  assert.equal(reviewed.code, 0, reviewed.stderr);
  const { review } = JSON.parse(reviewed.stdout);
  assert.deepEqual(review.elements.map(el => el.text), ["Buy"]);
  assert.deepEqual(review.observations, [{ message: "Check purchase wording", evidence: [review.elements[0].id] }]);
  console.log("PASS cli review command receives viewport PNG and returns cited evidence");
} finally {
  await rm(directory, { recursive: true, force: true, maxRetries: 5 });
}
