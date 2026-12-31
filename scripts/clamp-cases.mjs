import assert from "node:assert/strict";

function preview(override = "", prefix = "") {
  return `<span style="display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;
    overflow:hidden;width:260px;font:12px/16px Arial;${override}">${prefix}Please review the
    attached proposal before our meeting on Thursday. We will discuss the draft and send
    the final version to the team next week.</span>`;
}

export const clampCases = [
  {
    name: "a two-line inbox preview signals truncation without text-overflow",
    html: preview(),
    screenshots: true,
    verify(report) {
      const [issue] = report.analyses.truncation;
      assert.equal(issue.type, "ellipsis");
      assert.equal(issue.clientHeight, 32);
      assert.ok(issue.scrollHeight > issue.clientHeight);
      assert.equal(issue.scrollWidth, issue.clientWidth);
    },
  },
  {
    name: "an inline clamp with normal line height and padding still fits two lines",
    html: preview("display:-webkit-inline-box;line-height:normal;padding-block:4px"),
    verify: report => assert.equal(report.analyses.truncation[0].type, "ellipsis"),
  },
  {
    name: "a block with an inactive prefixed clamp silently clips at two lines",
    html: preview("display:block;height:32px"),
    expected: ["text-clipped"],
  },
  {
    name: "a fixed height cuts the second line before its ellipsis",
    html: preview("height:22px"),
    expected: ["text-clipped"],
    verify(report) {
      assert.match(report.findings.find(f => f.category === "text-clipped").message, /px high.*22px/);
    },
  },
  {
    name: "text-overflow alone cannot signal vertical clipping",
    html: preview("-webkit-line-clamp:none;height:32px;text-overflow:ellipsis"),
    expected: ["text-clipped"],
  },
  {
    name: "a line clamp leaves an overwide word clipped horizontally",
    html: preview("", "W".repeat(36) + " "),
    expected: ["text-clipped"],
    verify(report) {
      const [issue] = report.analyses.truncation;
      assert.ok(issue.scrollWidth > issue.clientWidth && issue.scrollHeight > issue.clientHeight);
    },
  },
];
