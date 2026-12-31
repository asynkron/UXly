import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../bin/uxly.mjs", import.meta.url));
const directory = await mkdtemp(join(tmpdir(), "uxly-cli-extensions-"));
const page = join(directory, "checkout.html");

function run(...args) {
  return new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [cli, ...args],
      { timeout: 180_000, maxBuffer: 2 * 1024 * 1024 }, (error, stdout, stderr) => {
        if (error && ![1, 2].includes(error.code)) return reject(error);
        resolve({ code: error?.code ?? 0, stdout, stderr });
      });
    child.stdin.end();
  });
}

const analyze = (...args) => run("analyze", page, "--json", ...args);

try {
  await writeFile(page, `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Checkout&#x202e; example</title>
    <style>form { display:grid; gap:16px; max-width:280px }
      input,button { padding:12px } @media(max-width:600px){ button { display:none } }</style>
    <form id="checkout"><input name="first" aria-label="First name" value="private-example">
      <input name="last" aria-label="Last name"><button type="submit">Buy</button></form>`);

  for (const args of [["--responsive", "--viewport", "800x600"], ["--no-screenshots", "--review-command", "unused"]]) {
    const result = await analyze(...args);
    assert.equal(result.code, 2, result.stderr);
    assert.equal(result.stdout, "");
    for (const arg of args.filter(arg => arg.startsWith("--"))) assert.ok(result.stderr.includes(arg), result.stderr);
  }
  console.log("PASS cli incompatible viewport and review options");

  const scan = await analyze("--responsive", "--no-screenshots", "--structure", "--fail-on", "warn");
  assert.equal(scan.code, 1, scan.stderr);
  const { viewportReports, score } = JSON.parse(scan.stdout);
  assert.deepEqual(viewportReports.map(r => r.viewport.width).sort((a, b) => a - b), [390, 768, 1440]);
  assert.equal(score, Math.min(...viewportReports.map(r => r.score)));
  for (const { viewport, findings, pageModel } of viewportReports) {
    assert.equal(pageModel.nodes.some(node => node.type === "button"), viewport.width !== 390);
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
  const saved = join(directory, "checkout.json");
  const reviewed = await run("analyze", page, "--viewport", "800x600", "--review-command", reviewer,
    "--structure", "--output", saved);
  assert.equal(reviewed.code, 0, reviewed.stderr);
  assert.match(reviewed.stdout, /Page structure \(800×600\)/);
  assert.match(reviewed.stdout, /^  \[\d+\] form .*high/m);
  assert.match(reviewed.stdout, /^    \[\d+\] button “Buy”/m);
  assert.doesNotMatch(reviewed.stdout, /private-example|\u202e/);
  console.log("PASS cli structure shows nested controls without input values");
  const { review } = JSON.parse(await readFile(saved, "utf8"));
  assert.deepEqual(review.elements.map(el => el.text), ["Buy"]);
  assert.deepEqual(review.observations, [{ message: "Check purchase wording", evidence: [review.elements[0].id] }]);
  console.log("PASS cli review command receives viewport PNG and returns cited evidence");

  const inbox = join(directory, "inbox.html");
  await writeFile(inbox, `<!doctype html><style>
    body{margin:0;height:100vh;background:linear-gradient(to right,#e2edf6 180px,white 180px)}
    nav{position:absolute;left:20px;top:24px}
    section{position:absolute;left:220px;top:24px;padding:24px;border:1px solid #222}
    </style><nav><a href="/">Folders</a></nav><section><h2>Inbox</h2><button>Compose</button></section>`);
  const visual = await run("analyze", inbox, "--viewport", "800x600", "--structure");
  assert.equal(visual.code, 0, visual.stderr);
  assert.match(visual.stdout, /\[visual-\d+\] sidebar/);
  assert.match(visual.stdout, /\[\d+\] panel “Inbox”/);
  assert.doesNotMatch(visual.stdout, /\[\d+\] section “Inbox”/);
  console.log("PASS cli structure describes a painted sidebar and named panel");

  const other = join(directory, "other.json");
  await writeFile(other, JSON.stringify(viewportReports[0]));
  for (const [args, message] of [
    [[saved], /two JSON reports/],
    [[saved, page], /Invalid JSON/],
    [[saved, other], /viewport/],
  ]) {
    const result = await run("compare", ...args, "--json");
    assert.equal(result.code, 2);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, message);
  }
  const comparison = await run("compare", saved, saved, "--json");
  assert.equal(comparison.code, 0, comparison.stderr);
  assert.deepEqual(JSON.parse(comparison.stdout), { patterns: [], findings: [] });
  console.log("PASS cli compares saved models offline and rejects incompatible reports");
} finally {
  await rm(directory, { recursive: true, force: true, maxRetries: 5 });
}
