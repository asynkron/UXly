import assert from "node:assert/strict";

function assertFullScore(report) {
  const { scoring } = report;
  assert.equal(report.score, 100);
  assert.equal(scoring.score, report.score);
  assert.equal(scoring.cap, null);
  assert.deepEqual(Object.fromEntries(Object.entries(scoring.dimensions).map(([name, part]) =>
    [name, part.weight])), { readability: 25, hierarchy: 20, interaction: 20, layout: 20, consistency: 15 });
  for (const dimension of Object.values(scoring.dimensions)) {
    assert.equal(dimension.score, 100);
    assert.deepEqual(dimension.deductions, []);
  }
}

function checkout(alternative) {
  return `<form style="display:flex;gap:32px">
    <div style="position:relative">
      <button type="submit" style="position:relative;z-index:1;padding:12px">Buy now</button>
      <div style="position:absolute;inset:0;z-index:2"></div>
    </div>
    ${alternative ? '<button type="submit" style="padding:12px">Pay by invoice</button>' : ""}
  </form>`;
}

export const scoringCases = [
  {
    name: "clear content earns full marks across all five dimensions",
    html: "<main><p>Choose your delivery date.</p></main>",
    verify: assertFullScore,
  },
  {
    name: "unverified contrast remains visible without deducting points",
    html: '<p style="color:white;background:linear-gradient(navy,black)">Delivery options</p>',
    verify(report) {
      assert.ok(report.findings.some(f => f.category === "contrast-unverified" && f.severity === "info"));
      assertFullScore(report);
    },
  },
  // Both reports show five examples and one summary. The underlying element
  // count must still affect both the readability score and the overall score.
  ...[[7, 52, 88], [70, 2, 76]].map(([count, readability, score]) => ({
    name: `score reflects all ${count} contrast failures despite summary grouping`,
    html: `<main style="display:grid;grid-template-columns:repeat(7,100px);color:#aaa">
      ${"<p>Price</p>".repeat(count)}</main>`,
    expected: Array(6).fill("low-contrast"),
    verify(report) {
      assert.equal(report.analyses.contrast.length, count);
      const dimension = report.scoring.dimensions.readability;
      assert.equal(dimension.deductions[0].count, count);
      assert.equal(dimension.score, readability);
      assert.equal(report.score, score);
    },
  })),
  {
    name: "an unreachable sole submit button caps the overall score",
    html: checkout(false),
    expected: ["blocked-interactive"],
    verify(report) {
      assert.equal(report.analyses.zIndex.blockedInteractive[0].blockedSubmit, true);
      assert.ok(report.scoring.weighted > report.score);
      assert.equal(report.scoring.cap.limit, 59);
      assert.equal(report.score, 59);
    },
  },
  {
    name: "an available alternative submit button prevents the cap",
    html: checkout(true),
    expected: ["blocked-interactive"],
    verify(report) {
      assert.equal(report.analyses.zIndex.blockedInteractive[0].blockedSubmit, false);
      assert.equal(report.scoring.cap, null);
      assert.equal(report.score, report.scoring.weighted);
      assert.ok(report.score > 59 && report.score < 100);
    },
  },
];
