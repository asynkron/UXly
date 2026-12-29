import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = await mkdtemp(join(tmpdir(), "uxly-patterns-"));
const refs = join(dir, "refs"), tests = join(dir, "tests");

async function save(folder, id, tags) {
  const elements = Object.values(tags).reduce((a, b) => a + b, 0);
  const page = { elements, tags, headingGroups: { h2: tags.h2 ?? 0 }, pointerTargets: 0, textElements: 0 };
  const metrics = { textBlocks: 8, imageCount: 0, competingImages: 0, whitespacePercent: 90 };
  const report = {
    totalElementsAnalyzed: elements, consistency: {}, viewport: { width: 1440, height: 900, mobile: false },
    analyses: { visualHierarchy: { metrics }, frequencies: { page, viewport: page } },
  };
  await writeFile(join(folder, id + ".json"), JSON.stringify(report));
}

try {
  await mkdir(refs);
  await mkdir(tests);
  await save(refs, "short", { h2: 1, div: 9 });
  await save(refs, "long", { img: 10, h2: 2, div: 88 });
  for (const id of ["home", "news", "tickets", "survey"]) {
    await save(tests, id + "-before", { div: 20 });
    await save(tests, id + "-after", { h2: 2, div: 8 });
  }
  for (const id of ["inyerface", "inyerface-form", "berkshire"]) await save(tests, id, { div: 10 });
  await save(tests, "arngren", { div: 1000 });
  await save(tests, "yale", { canvas: 1 });

  const script = fileURLToPath(new URL("./patterns.mjs", import.meta.url));
  const result = JSON.parse(execFileSync(process.execPath, [script, refs, tests], { encoding: "utf8" }));
  assert.deepEqual(result.tagFrequencies.img.reference, { present: 1, pages: 2, medianPerHundred: 5 });
  assert.equal(result.tagFrequencies.canvas.controls.present, 1);
  assert.equal(result.reference.withRepeatedHeadings, 1);
  assert.equal(result.reference.fields.textBlocksPerMP.median, 6.173);
  assert.equal(result.challenges.fields.elements.max, 1000);
  assert.equal(result.withoutArngren.fields.elements.max, 20);
  assert.equal(result.medianPairedChangePct, -50);
  assert.equal(result.repaired.withRepeatedHeadings, 4);
  console.log("PASS page weighting, absent tags, matched repairs and outlier comparison");
} finally {
  await rm(dir, { recursive: true, force: true });
}
