import assert from "node:assert/strict";

function periods(css = "") {
  return `<style>
    div{display:inline-flex}
    button{font:16px Arial;color:#111;background:#eee;border:1px solid #444;
      border-radius:0;padding:0 16px;height:40px}
    button:first-child{border-radius:8px 0 0 8px}
    button:last-child{border-radius:0 8px 8px 0}
    ${css}
  </style>
  <div role="group" aria-label="Period">
    <button role="radio" aria-checked="true">Last 3 months</button>
    <button role="radio" aria-checked="false">Last 30 days</button>
    <button role="radio" aria-checked="false">Last 7 days</button>
  </div>`;
}

function checkRadiusWarning(report) {
  assert.deepEqual(report.analyses.repeatedComponents.map(item => item.reasons), [["item corner radii differ"]]);
}

export const segmentedCases = [
  {
    name: "connected period buttons round only their shared outline",
    html: periods(),
  },
  {
    name: "a reversed vertical group shares borders in rendered order",
    html: periods(`div{flex-direction:column-reverse}
      button + button{margin-bottom:-1px}
      button:first-child{border-radius:0 0 8px 8px}
      button:last-child{border-radius:8px 8px 0 0}`),
  },
  {
    name: "separate buttons do not share an outline",
    html: periods("div{gap:12px}"),
    expected: ["component-inconsistency"],
    verify: checkRadiusWarning,
  },
  {
    name: "connected buttons with mismatched outer radii still differ",
    html: periods("button:last-child{border-radius:0 16px 16px 0}"),
    expected: ["component-inconsistency"],
    verify: checkRadiusWarning,
  },
  {
    name: "a rounded internal seam still differs from its peers",
    html: periods("button:first-child{border-radius:8px}"),
    expected: ["component-inconsistency"],
    verify: checkRadiusWarning,
  },
];
