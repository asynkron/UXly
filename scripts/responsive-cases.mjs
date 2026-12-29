import assert from "node:assert/strict";

const mobile = { width: 390, height: 844, mobile: true };
const productRow = `<div style="width:1140px;text-align:right">
  <a href="/compare">Compare models</a></div>`;

function actions(column) {
  return `<div style="display:grid;grid-template-columns:132px 132px;grid-template-rows:48px;gap:12px">
    <button class="open" style="grid-area:1/1">Open</button>
    <button class="details" style="grid-area:1/${column}">Details</button>
  </div>`;
}

export const responsiveCases = [
  {
    name: "Arngren-style fixed width puts a product link off the page",
    html: productRow,
    expected: ["horizontal-overflow"],
    verify: report => assert.equal(report.analyses.responsive.metrics.offscreenControls, 1),
  },
  {
    name: "a local horizontal scroller contains the same wide product row",
    html: `<div style="overflow-x:auto">${productRow}</div>`,
    verify: report => assert.equal(report.analyses.responsive.metrics.offscreenControls, 0),
  },
  {
    name: "a decorative background extends beyond the layout",
    html: `<div aria-hidden="true" style="width:1200px;height:20px;background:#def"></div>
      <a href="/compare">Compare models</a>`,
  },
  {
    name: "a legacy layout shrinks the entire page on a phone",
    viewport: mobile,
    html: `<p>View the latest prices.</p>`,
    expected: ["mobile-scale"],
    verify: report => assert.ok(report.analyses.responsive.metrics.scale < 0.8),
  },
  {
    name: "the same content uses a device-width mobile viewport",
    viewport: mobile,
    html: `<meta name="viewport" content="width=device-width, initial-scale=1">
      <p>View the latest prices.</p>`,
    verify: report => assert.equal(report.analyses.responsive.metrics.scale, 1),
  },
  {
    name: "a roomy button contains a tiny label",
    html: `<button style="padding:14px"><span style="font-size:10px">View cart</span></button>`,
    expected: ["tiny-ui-text"],
    verify: report => assert.equal(report.analyses.responsive.metrics.tinyControls, 1),
  },
  {
    name: "a readable label includes a small superscript",
    html: `<button style="padding:14px;font-size:12px">View cart<sup style="font-size:9px">12</sup></button>`,
  },
  {
    name: "two actions occupy the same grid cell",
    html: actions(1),
    expected: ["overlapping-controls"],
    verify: report => assert.deepEqual(report.analyses.responsive.issues[0].overlaps,
      [{ selector: "button.open", coveringSelector: "button.details" }]),
  },
  {
    name: "two actions occupy separate cells",
    html: actions(2),
    verify: report => assert.equal(report.analyses.responsive.metrics.overlappingControls, 0),
  },
];
