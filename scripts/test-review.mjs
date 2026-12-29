import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { reviewPage } from "../lib/review.mjs";

function node(tag, innerText, x) {
  return {
    localName: tag, innerText,
    get value() { throw new Error("Field value accessed"); },
    getBoundingClientRect: () => ({ x, y: 0, top: 0, right: x + 80, left: x, bottom: 40, width: 80, height: 40 }),
    closest: selector => selector.includes("textarea") && tag === "textarea",
    querySelector: () => null, getAttribute: () => null, checkVisibility: () => true,
  };
}

const cdp = {
  async send(method, { expression }, id) {
    assert.equal(method, "Runtime.evaluate");
    assert.equal(id, "tab");
    const value = runInNewContext(expression, {
      innerWidth: 800, innerHeight: 600,
      document: { querySelectorAll: () => [
        node("button", "Continue", 12), node("textarea", "private", 32), node("button", "offscreen", 920),
      ] },
    });
    return { result: { value: structuredClone(value) } };
  },
};

const directory = await mkdtemp(join(tmpdir(), "uxly-review-"));
try {
  const command = join(directory, "local reviewer.mjs");
  await writeFile(command, `#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const text = readFileSync(0, "utf8");
const input = JSON.parse(text);
assert.doesNotMatch(text, /private|offscreen/);
assert.equal(input.elements.length, 2);
assert.equal(input.elements[0].text, "Continue");
assert.equal(input.viewport.width, 800);
assert.equal(input.findings[0].category, "low-contrast");
const mode = input.screenshotBase64;
if (mode === "oversized") console.log("x".repeat(70000));
else if (mode === "invalid") console.log("oops");
else if (mode === "failure") process.exit(7);
else console.log(JSON.stringify({ observations: [{
  message: "Faint action", evidence: mode === "missing" ? [] : [mode], score: 0
}] }));
`, { mode: 0o700 });
  const report = { findings: [{ severity: "error", category: "low-contrast", message: "Faint", raw: "private" }] };
  const review = mode => reviewPage(cdp, "tab", report, mode, command);
  const result = await review("e1");
  assert.deepEqual(result.observations, [{ message: "Faint action", evidence: ["e1"] }]);
  assert.deepEqual(result.elements.map(el => el.id), ["e1"]);
  await assert.rejects(review("missing"), /valid element evidence/);
  await assert.rejects(review("e3"), /valid element evidence/);
  await assert.rejects(review("oversized"), /64 KiB/);
  await assert.rejects(review("invalid"), /return JSON/);
  await assert.rejects(review("failure"), /failed \(7\)/);
  await assert.rejects(review(null), /screenshot/);
  console.log("PASS review command evidence, privacy and output validation");
} finally {
  await rm(directory, { recursive: true, force: true });
}
