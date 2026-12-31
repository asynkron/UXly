import assert from "node:assert/strict";
import { comparePageModels } from "../lib/site-patterns.mjs";
import { scoreViews, visibleRoles } from "./score-model-sites.mjs";

{
  const bar = { left: 0, top: 0, width: 900, bottom: 60, right: 900, height: 60 };
  const actual = visibleRoles({ nodes: [
    { type: "navigation", visualType: "header", rect: bar },
    { type: "button", visualType: "search-input", rect: bar },
    { visualType: "sidebar", rect: { ...bar, right: 0, left: -900 } },
    { visualType: "dialog", rect: { ...bar, top: 800, bottom: 860 } },
  ] }, 1000, 800);
  assert.deepEqual(actual, { sidebar: 0, search: 1, header: 1, dialog: 0 });
  const dashboard = visibleRoles({ nodes: [
    { purpose: "metric", rect: bar },
    { purpose: "metric", rect: { ...bar, top: 780, bottom: 840 } },
    { visualType: "toolbar", type: "form", rect: { ...bar, top: 100, bottom: 160 } },
    { type: "table", rect: { ...bar, top: 176, bottom: 790 } },
  ] }, 1000, 800, true);
  assert.equal(dashboard.metrics, 1);
  assert.equal(dashboard.tablebar, 1);
  const scores = scoreViews([{ actual, expected: { sidebar: "2", search: "?", header: "1", dialog: "0" } }]);
  assert.deepEqual(scores.map(s => [s.reviewed, s.correct, s.present, s.exactWhenPresent]),
    [[1, 0, 1, 0], [0, 0, 0, 0], [1, 1, 1, 1], [1, 1, 0, 0]]);
  console.log("PASS visual reviews count only visible roles and skip uncertain labels");
}

function capture(number, options = {}) {
  const { search = true, below = false, ambiguous = false, links = 1 } = options;
  const nodes = [];
  function add(type, parent, top = 0, visualType = type) {
    const id = parent ? `${number}-${nodes.length}` : "page";
    const node = {
      id, type, visualType, name: `Page ${number} text`, selector: `div.page-${number}`,
      parentId: parent?.id ?? null, childIds: [],
      rect: { top, bottom: top + 32, left: 10, right: 410, width: 400, height: 32 },
    };
    nodes.push(node);
    parent?.childIds.push(id);
    return node;
  }
  const page = add("page");
  const header = add("header", page);
  const nav = add("navigation", header);
  for (let i = 0; i < links; i++) add("link", nav);
  if (search) add("search-input", header, 8);
  const main = add("main-content", page);
  const panel = add("section", main, 80, "panel");
  add("heading", add("panel-header", panel, 88), 90);
  add("toolbar", panel, below ? 260 : 140);
  add("table", panel, 200);
  if (ambiguous) {
    add("navigation", add("header", page));
    add("list", add("panel", main));
  }
  return {
    url: `https://test.example/p${number}`,
    viewport: { width: 1000, height: 800, mobile: false },
    pageModel: { version: 1, rootId: "page", nodes, relations: [] },
  };
}

const normal = [1, 2, 3].map(n => capture(n, { links: n }));
const other = capture(4, { search: false, below: true });
const rows = [...normal, other];
const { patterns, findings } = comparePageModels(rows);
assert.deepEqual(patterns, [
  { region: "header", context: "page", slots: ["navigation", "search-input"], support: 3, sampleSize: 4 },
  { region: "panel", context: "main-content", slots: ["heading", "toolbar", "table"], support: 3, sampleSize: 4 },
]);
assert.equal(findings.length, 2);
for (const issue of findings) {
  assert.equal(issue.category, "component-structure-drift");
  assert.equal(issue.severity, "info");
  assert.equal(issue.url, other.url);
  assert.ok(other.pageModel.nodes.some(node => node.id === issue.componentId));
  assert.deepEqual(issue.evidence.referenceUrls, normal.map(row => row.url));
}
assert.deepEqual(findings.map(f => f.evidence.observedSlots), [["navigation"], ["heading", "table", "toolbar"]]);
assert.doesNotMatch(JSON.stringify({ patterns, findings }), /Page 4 text|div.page-/);
console.log("PASS site patterns compare unique slots and rendered order independent of labels and row counts");

const tools = [1, 2, 3, 4].map(number => {
  const report = capture(number);
  const nodes = report.pageModel.nodes;
  const toolbar = nodes.find(node => node.type === "toolbar");
  function control(id, type, purpose, left, offset) {
    const top = toolbar.rect.top + offset;
    nodes.push({ id, type, purpose, parentId: toolbar.id, childIds: [],
      rect: { top, bottom: top + 24, left, right: left + 40, width: 40, height: 24 } });
    toolbar.childIds.push(id);
  }
  control("query", "search-input", "search", 10, number);
  if (number !== 4) control("create", "button", "primary-action", 120, 0);
  return report;
});
const learned = comparePageModels(tools);
assert.equal(learned.findings.length, 1);
assert.deepEqual(learned.findings[0].evidence.slots, ["search-input", "primary-action"]);
assert.equal(learned.findings[0].evidence.region, "toolbar");
console.log("PASS a toolbar can lose its primary action despite consistent panel structure");

assert.deepEqual(comparePageModels([...rows, normal[0], other]), { patterns, findings });
for (const group of [
  [normal[0], normal[0], normal[1], other],
  [...rows, capture(5, { search: false, below: true })],
  [...rows, capture(3, { search: false, below: true })],
  [normal[0], normal[1], capture(3, { ambiguous: true }), other],
]) assert.deepEqual(comparePageModels(group), { patterns: [], findings: [] });
assert.deepEqual(comparePageModels([...normal, capture(4, { ambiguous: true })]).findings, []);
assert.deepEqual(comparePageModels([...normal, capture(4, { links: 32 })]).findings, []);
const sideBySide = capture(4, { below: true });
Object.assign(sideBySide.pageModel.nodes.find(n => n.type === "toolbar").rect, { left: 420, right: 820 });
assert.deepEqual(comparePageModels([...normal, sideBySide]).findings, []);
const unrelated = capture(4);
unrelated.pageModel.nodes.find(n => n.type === "table").type = "image";
assert.deepEqual(comparePageModels([...normal, unrelated]).findings, []);
console.log("PASS repeated captures, ambiguous regions and weak majorities stay quiet");

const local = rows.map(row => ({ ...row, url: `file:///tmp/site${new URL(row.url).pathname}.html` }));
assert.equal(comparePageModels(local).findings.length, 2);
assert.throws(() => comparePageModels([...local, { ...other, url: "file:///tmp/other/page.html" }]), /directory/);
assert.throws(() => comparePageModels([...normal, { ...other, url: "https://other.example/" }]), /origin/);
for (const patch of [{ width: 900 }, { height: 640 }, { mobile: true }]) {
  assert.throws(() => comparePageModels([...normal, { ...other, viewport: { ...other.viewport, ...patch } }]), /viewport/);
}
assert.throws(() => comparePageModels([{ ...other, viewportReports: [other] }]), /responsive/);
assert.throws(() => comparePageModels([{ ...other, pageModel: null }]), /pageModel/);
assert.throws(() => comparePageModels([null]), /report/);
const cyclic = capture(1);
cyclic.pageModel.nodes[1].childIds.push("page");
assert.throws(() => comparePageModels([cyclic]), /pageModel/);
console.log("PASS site comparison rejects mixed origins, viewports, responsive reports and invalid trees");
