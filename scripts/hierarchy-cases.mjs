import assert from "node:assert/strict";

// Hold the images, labels and occupied area constant. Only the horizontal
// position of each row changes between the two catalogue layouts.
function catalogue(stagger, role = "") {
  const image = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='136' height='136'%3E%3Crect width='136' height='136' fill='%23c9dfe9'/%3E%3Ccircle cx='68' cy='68' r='48' fill='%23263745'/%3E%3C/svg%3E";
  return `<main ${role ? `role="${role}"` : ""} style="position:relative">
    ${Array.from({ length: 24 }, (_, i) => {
      const row = Math.floor(i / 6);
      return `<div style="position:absolute;left:${i % 6 * 144 + row * stagger}px;top:${row * 168}px">
        <img src="${image}" alt="" style="display:block;width:136px;height:136px">Camera ${i + 1}
      </div>`;
    }).join("")}
  </main>`;
}

function guide(weight) {
  return `<style>h2, p { margin:0; font:inherit } h2 { font-weight:${weight} }</style>
    <article><h2>Equipment</h2><p>Choose a lens for your camera.</p>
    <h2>Exposure</h2><p>Adjust the shutter speed.</p>
    <h2>Composition</h2><p>Frame the subject.</p></article>`;
}

export const hierarchyCases = [
  {
    name: "dense product catalogue has consistent columns",
    html: catalogue(0),
    verify: report => assert.equal(report.analyses.visualHierarchy.metrics.alignedImagePercent, 100),
  },
  {
    name: "crowded catalogue of competing images lacks consistent columns",
    html: catalogue(16),
    expected: ["visual-clutter"],
    verify: report => assert.equal(report.analyses.visualHierarchy.metrics.competingImages, 24),
  },
  {
    name: "structured comparison grid avoids a clutter warning",
    html: catalogue(16, "grid"),
  },
  {
    name: "equal-sized headings use weight for emphasis",
    html: guide(700),
  },
  {
    name: "headings look like continuation lines of body copy",
    html: guide(400),
    expected: ["weak-heading-hierarchy"],
    verify: report => assert.equal(report.analyses.visualHierarchy.metrics.indistinctHeadings, 3),
  },
];
