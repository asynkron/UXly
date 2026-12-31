import assert from "node:assert/strict";

const style = `<style>
  * { box-sizing:border-box }
  main { width:640px }
  .row { display:flex; align-items:center; justify-content:space-between; margin-bottom:16px }
  .buttons, .filters, [role=tablist] { display:flex; align-items:center; gap:12px }
  button, input, select { height:36px; padding:6px 12px }
  h2 { margin:0; font-size:18px }
  [role=grid] { height:96px }
</style>`;
const search = '<input aria-label="Filter orders" type="search" aria-controls="orders">';
const actions = '<div class="buttons"><button>Columns</button><button>Export</button></div>';
const orders = '<div role="grid" id="orders">Orders</div>';
const shell = (row, body = orders) => style + '<main>' + row + body + '</main>';
const toolbars = model => model.nodes.filter(node => node.type === "toolbar");

function checkRow({ pageModel: model }) {
  const bars = toolbars(model);
  assert.equal(bars.length, 1);
  const bar = bars[0];
  assert.equal(bar.purpose, "actions");
  assert.equal(bar.rect.width, 640);
  const buttons = model.nodes.find(node => node.type === "button-group");
  assert.equal(buttons.parentId, bar.id);
  assert.equal(buttons.childIds.length, 2);
  assert.ok(bar.childIds.includes(buttons.id));
  const field = model.nodes.find(node => node.type === "search-input");
  if (field) {
    const grid = model.nodes.find(node => node.type === "data-grid");
    assert.ok(model.relations.some(edge =>
      edge.from === field.id && edge.to === grid.id && edge.type === "controls"));
  }
}

export const tableToolbarCases = [
  ...["flex", "grid"].map(display => ({
    name: `nested ${display} regions form a single toolbar spanning a grid`,
    html: shell(`<div class="row" style="display:${display};grid-template-columns:auto auto">
      <div role="group"><div>${search}</div></div><div>${actions}</div></div>`),
    verify(report) {
      checkRow(report);
      const model = report.pageModel;
      assert.equal(model.nodes.find(n => n.type === "group").parentId, toolbars(model)[0].id);
    },
  })),
  {
    name: "a search field with a scope selector forms a toolbar with the actions",
    html: shell(`<div class="row"><div class="filters">${search}
      <select aria-label="Status"><option>All orders</option></select></div>${actions}</div>`),
    verify(report) {
      checkRow(report);
      const model = report.pageModel;
      assert.equal(model.nodes.find(n => n.type === "input-group").parentId, toolbars(model)[0].id);
    },
  },
  {
    name: "independent control layers above a grid belong to its painted section",
    html: style + `<main style="position:relative">
      <section style="background:#eee;padding-top:52px">${orders}</section>
      <div style="position:absolute;top:0;right:0">${actions}</div>
      <div style="position:absolute;top:0;left:0">${search}</div></main>`,
    verify(report) {
      checkRow(report);
      const model = report.pageModel;
      assert.equal(toolbars(model)[0].parentId, model.nodes.find(n => n.type === "section").id);
      assert.equal(model.nodes.find(n => n.type === "search-input").parentId, toolbars(model)[0].id);
    },
  },
  {
    name: "tabs and actions share the visible width of a wider scrolling table",
    html: shell(`<div class="row"><div role="tablist">
        <button role="tab">Orders</button><button role="tab">Returns</button></div>${actions}</div>`,
      `<div role="tabpanel"><div style="overflow:auto;border:1px solid">
        <table style="width:1200px;height:120px"><tr><td>Order number</td></tr></table></div></div>`),
    verify(report) {
      checkRow(report);
      const model = report.pageModel;
      assert.equal(model.nodes.find(n => n.type === "tab-bar").parentId, toolbars(model)[0].id);
      assert.ok(model.nodes.find(n => n.type === "table").rect.width > 640);
    },
  },
  {
    name: "an inferred filter toolbar extends to include the adjacent action group",
    html: shell(`<div class="row"><div class="filters">${search}
      <button>Status</button><button>Priority</button></div>${actions}</div>`),
    verify: checkRow,
  },
  {
    name: "explicit toolbar ownership is preserved",
    html: shell(`<div role="toolbar" aria-label="Order actions" class="row">${search}${actions}</div>`),
    verify(report) {
      checkRow(report);
      assert.equal(toolbars(report.pageModel)[0].name, "Order actions");
    },
  },
  ...[
    ["a lone search field", search],
    ["two independent searches", `<div class="row">${search}${search}${actions}</div>`],
    ["an unrelated form", `<form class="row">${search}${actions}</form>`],
    ["a title and actions", `<div class="row">${search}<h2>Orders</h2>${actions}</div>`],
    ["separate painted panels", `<div class="row"><div style="background:#eee">${search}</div>
      <div style="background:#eee">${actions}</div></div>`],
    ["a short row at one edge", `<div class="row" style="width:440px">${search}${actions}</div>`],
    ["controls far above a grid", `<div class="row" style="margin-bottom:96px">${search}${actions}</div>`],
  ].map(([description, row]) => ({
    name: "no table toolbar for " + description,
    html: shell(row),
    verify: ({ pageModel }) => assert.deepEqual(toolbars(pageModel), []),
  })),
];
