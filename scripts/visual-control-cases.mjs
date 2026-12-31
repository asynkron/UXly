import assert from "node:assert/strict";

const icon = '<svg aria-hidden="true" width="16" height="16"><circle cx="8" cy="8" r="6"/></svg>';
const rowStyle = '<style>button { width:36px; height:36px; padding:0; border:0 }</style>';
const buttons = count => Array.from({ length: count }, (_, i) =>
  `<button aria-label="Tool ${i + 1}">${icon}</button>`).join("");
const row = count => `<div style="display:flex;gap:4px">${buttons(count)}</div>`;
function one(report, type) {
  const found = report.pageModel.nodes.filter(n => n.type === type);
  assert.equal(found.length, 1, JSON.stringify(found));
  return found[0];
}

function pages(labels) {
  return `<style>ul { display:flex; list-style:none; padding:0 } li a { display:grid;
    place-items:center; min-width:36px; height:36px; color:#114477; border:1px solid #444 }</style>
    <nav><ul>${labels.map((text, i) => `<li><a href="/${i}">${text}</a></li>`).join("")}</ul></nav>`;
}

export const visualControlCases = [
  {
    name: "a docked vertical tool strip spans independent icon layers",
    html: rowStyle + `<main style="position:fixed;inset:0">
      ${Array.from({ length: 7 }, (_, i) =>
        `<div style="position:absolute;right:4px;top:${72 + 40 * i}px">
          <button aria-label="Tool ${i}">${icon}</button></div>`).join("")}
      </main>`,
    verify(report) {
      const tools = one(report, "toolbar");
      assert.equal(tools.childIds.length, 7);
      assert.equal(tools.rect.width, 36);
      assert.equal(tools.parentId, one(report, "main-content").id);
    },
  },
  ...[13, 8].map(count => ({
    name: `a compact strip of ${count} icon buttons reads as one toolbar through a wrapper`,
    html: rowStyle + `<section><div style="display:inline-block;padding:4px;background:#eee">${row(count)}</div></section>`,
    verify(report) {
      const tools = one(report, "toolbar");
      assert.equal(tools.purpose, "actions");
      assert.equal(tools.childIds.length, count);
      assert.ok(tools.evidence.some(reason => reason.includes("icon controls")));
      assert.equal(one(report, "section").parentId, "page");
    },
  })),
  {
    name: "unwrapped controls form a toolbar in visual order without absorbing a distant action",
    html: rowStyle + `<main style="display:flex;gap:4px">${buttons(6)}
      <button style="margin-left:80px" aria-label="Help">${icon}</button></main>`,
    verify(report) {
      const tools = one(report, "toolbar");
      const main = one(report, "main-content");
      assert.equal(tools.parentId, main.id);
      assert.equal(tools.childIds.length, 6);
      assert.equal(report.pageModel.nodes.find(n => n.name === "Help").parentId, main.id);
    },
  },
  {
    name: "an explicit toolbar keeps its name and confidence",
    html: rowStyle + `<div role="toolbar" aria-label="Edit">${row(6)}</div>`,
    verify(report) {
      const tools = one(report, "toolbar");
      assert.equal(tools.name, "Edit");
      assert.equal(tools.confidence, "high");
    },
  },
  {
    name: "ordinary button groups and text fields remain distinct",
    html: rowStyle + row(3) + `<div style="display:flex;gap:8px;margin-top:12px">
      <input aria-label="Name"><input aria-label="City"></div>`,
    verify(report) {
      one(report, "button-group");
      one(report, "input-group");
      assert.equal(report.summary.componentCounts.toolbar, undefined);
    },
  },
  {
    name: "a matrix of icons does not create one toolbar per row",
    html: rowStyle + `<div style="display:grid;grid-template-columns:repeat(5,36px);gap:4px">${buttons(10)}</div>`,
    verify: report => assert.equal(report.summary.componentCounts.toolbar, undefined),
  },
  {
    name: "text buttons and explicit tabs are not icon toolbars",
    html: rowStyle + `<div style="display:flex;gap:4px">${["A", "B", "C", "D", "E"].map(letter =>
      `<button>${letter}</button>`).join("")}</div>
      <div role="tablist" style="display:flex;gap:4px;margin-top:12px">${buttons(6).replaceAll("<button ", '<button role="tab" ')}</div>`,
    verify(report) {
      one(report, "button-group");
      one(report, "tab-bar");
      assert.equal(report.summary.componentCounts.toolbar, undefined);
    },
  },
  ...[["1", "2", "3"], ["Previous", "6", "7", "8", "Next"]].map(labels => ({
    name: `navigation with consecutive pages ${labels.join(" ")} shares a single pagination region`,
    html: pages(labels),
    verify(report) {
      const pager = one(report, "pagination");
      assert.ok(pager.evidence.some(reason => reason.includes("page numbers")));
      assert.equal(report.summary.componentCounts.link, labels.length);
    },
  })),
  ...[["Home", "Work", "About"], ["2022", "2023", "2024"], ["1", "2", "4"]].map(labels => ({
    name: `navigation with ${labels.join(" ")} has insufficient pagination evidence`,
    html: pages(labels),
    verify(report) {
      one(report, "navigation");
      assert.equal(report.summary.componentCounts.pagination, undefined);
    },
  })),
];
