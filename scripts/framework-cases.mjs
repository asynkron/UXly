import assert from "node:assert/strict";

const tiles = [["Revenue", "$53,800"], ["Customers", "2,312"], ["Retention", "94.3%"]];
const tileCSS = `<style>
  * { box-sizing:border-box }
  dl, dd { margin:0 }
  .tiles { display:flex; gap:16px }
  .tile { width:220px; height:124px; padding:16px; border:1px solid #999; border-radius:12px }
  dt, .caption { font-size:14px }
  dd, .value { font-size:28px; font-weight:600 }
</style>`;
const metrics = model => model.nodes.filter(node => node.purpose === "metric");

export const frameworkCases = [
  {
    name: "field-shaped query openers and keyword prompts in a masthead",
    html: `<header style="display:flex;gap:12px">
      <button style="width:260px;display:flex;justify-content:center;height:36px">
        <span style="flex:1;text-align:left">Search…</span><kbd>⌘K</kbd>
      </button>
      <input aria-label="Docs" style="width:220px" placeholder="Type keywords…">
      </header><input aria-label="Tags" style="margin-top:24px;width:220px;height:36px" placeholder="Enter keywords">`,
    verify({ pageModel }) {
      assert.deepEqual(pageModel.nodes.filter(n => n.visualType === "search-input").map(n => n.type),
        ["button", "search-input"]);
      assert.equal(pageModel.nodes.find(n => n.name === "Tags").type, "text-input");
    },
  },
  ...[16, 60].map(gap => ({
    name: `narrow product filter with a final action ${gap}px below`,
    html: `<main style="width:360px">
      <div style="background:#eee;padding:16px">
        <h2 style="margin:0 0 12px">Products</h2>
        <div style="display:flex;gap:8px;align-items:center">
          <form><input type="search" aria-label="Find products" style="width:240px;height:48px"></form>
          <button style="height:28px">Options</button>
        </div>
        <button style="height:36px;margin-top:${gap}px">Add new product</button>
      </div>
      <div role="grid" style="height:120px">Catalog</div></main>`,
    verify({ pageModel }) {
      const bars = pageModel.nodes.filter(n => n.visualType === "toolbar");
      assert.deepEqual(bars.map(n => n.rect.height), gap === 16 ? [100] : []);
    },
  })),
  {
    name: "a painted fixed strip with distributed links is a single masthead",
    html: `<main style="margin-top:100px"><div style="position:fixed;inset:0 0 auto;background:#eee;display:flex;
      justify-content:space-between;align-items:center;height:56px">
      <a href="/">Home</a><a href="/blog">Blog</a><button style="height:36px">Settings</button>
      </div><h1>Playground</h1></main>`,
    verify({ pageModel }) {
      assert.equal(pageModel.nodes.filter(n => n.visualType === "header").length, 1);
      assert.ok(!pageModel.nodes.some(n => n.visualType === "panel"));
    },
  },
  ...[false, true].map(shaded => ({
    name: `a bottom corner decision panel on a ${shaded ? "shaded" : "visible"} page`,
    html: `<h1>Documentation</h1>
      ${shaded ? '<div style="position:fixed;inset:0;background:rgba(0,0,0,.4)"></div>' : ""}
      <div role="dialog" style="position:fixed;bottom:16px;right:16px;border:1px solid #999;
        background:white;padding:16px;width:300px;height:160px">
        <h2>Preferences</h2><button style="height:36px">Continue</button></div>`,
    verify({ pageModel }) {
      assert.equal(pageModel.nodes.find(n => n.type === "dialog").visualType, shaded ? "dialog" : "popover");
    },
  })),
  {
    name: "illustrated promos in a transparent gutter are separate from navigation",
    html: `<style>body{margin:0;display:flex}main{width:820px;height:800px}a,img{display:block}</style>
      <main><h1>Products</h1></main><div style="width:180px;height:800px">
        ${["Summer", "Autumn"].map(name => `<a href="/${name}" style="margin:40px 10px 0">
          <img alt="${name}" width="160" height="120" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='120'%3E%3Crect width='160' height='120' fill='silver'/%3E%3C/svg%3E">
        </a>`).join("")}</div>`,
    verify({ pageModel }) {
      assert.equal(pageModel.nodes.filter(n => n.visualType === "media").length, 2);
      assert.ok(!pageModel.nodes.some(n => n.visualType === "sidebar"));
    },
  },
  {
    name: "a filter prompt in a row of controls indicates a query",
    html: `<div style="display:flex;gap:12px">
        <input aria-label="Task name" placeholder="Filter tasks…" style="height:32px">
        <button>Status</button><button>Priority</button></div>
      <input aria-label="Part" placeholder="Filter type" style="margin-top:24px;height:32px">`,
    verify({ pageModel }) {
      assert.deepEqual(pageModel.nodes.filter(n => n.visualType === "search-input").map(n => n.name), ["Task name"]);
    },
  },
  ...[false, true].map(wrapped => ({
    name: `numeric dashboard tiles with ${wrapped ? "layered wrappers" : "a definition list"}`,
    sameView: "dashboard metrics",
    html: tileCSS + (wrapped ?
      `<div class="tiles">${tiles.map(([caption, value]) => `<div data-slot="card" class="tile card">
        <div><div class="caption">${caption}</div></div><div class="value">${value}</div></div>`).join("")}</div>` :
      `<dl class="tiles">${tiles.map(([caption, value]) =>
        `<div class="tile"><dt>${caption}</dt><dd>${value}</dd></div>`).join("")}</dl>`),
    verify({ pageModel }) {
      const cards = metrics(pageModel);
      assert.deepEqual(cards.map(c => c.name), tiles.map(([caption]) => caption));
      assert.ok(cards.every(c => c.visualType === "card"));
    },
  })),
  {
    name: "one prominent number and two normal text blocks are not repeated metrics",
    expected: ["component-inconsistency"],
    html: tileCSS + `<div class="tiles">${tiles.map(([caption, value], i) =>
      `<div class="tile card"><div class="caption">${caption}</div>
        <div class="${i ? "" : "value"}">${value}</div></div>`).join("")}</div>`,
    verify({ pageModel }) { assert.equal(metrics(pageModel).length, 0); },
  },
  {
    name: "short counters with a quieter second count keep their captions",
    html: tileCSS + `<div class="tiles">${["Sales", "Orders", "Likes"].map(label =>
      `<div class="tile" style="height:74px;padding:12px">
        <div style="font-weight:600">132 ${label}</div><div>16 today</div></div>`).join("")}</div>`,
    verify({ pageModel }) {
      assert.deepEqual(metrics(pageModel).map(n => n.name), ["Sales", "Orders", "Likes"]);
    },
  },
  {
    name: "a wide demo outside a mobile viewport does not turn the visible page into a sidebar",
    viewport: { width: 390, height: 844, mobile: true },
    expected: ["horizontal-overflow"],
    html: `<meta name="viewport" content="width=device-width, initial-scale=1">
      <style>body{margin:0}button{display:block;width:300px;height:40px;margin-bottom:16px}</style>
      <div style="width:1080px;display:flex">
        <div style="width:340px;height:2400px">${["Edit", "Update", "Delete", "Save"].map(name =>
          `<button>${name}</button>`).join("")}</div>
        <div style="width:700px"><h1>Preview</h1></div></div>`,
    verify({ pageModel }) {
      assert.ok(!pageModel.nodes.some(n => n.visualType === "sidebar"));
    },
  },
  {
    name: "a settings panel with small controls beside an unbounded canvas",
    html: `<h1 style="width:300px">Preview</h1><div style="position:fixed;top:48px;right:16px;width:280px;height:600px;background:#eee">
      ${["Light", "Dark", "Compact", "Large"].map(name =>
        `<button style="display:block;width:100px;height:36px;margin:24px">${name}</button>`).join("")}</div>`,
    verify({ pageModel }) {
      assert.deepEqual(pageModel.nodes.filter(n => n.visualType === "sidebar").map(n => n.rect.left), [704]);
    },
  },
  {
    name: "a header alongside a rail leaves the full height of the rail visible",
    html: `<style>
        body { margin:0 }
        .rail { position:fixed; inset:0 auto 0 0; width:200px; background:#eee }
        a { display:block; padding:12px }
        main, header { margin-left:200px; padding:16px } main { min-height:700px }
        header { background:#eee; height:56px; box-sizing:border-box }
      </style><div class="rail"><a href="/">Home</a><a href="/news">News</a>
      <a href="/settings">Settings</a></div>
      <header>Overview</header><main><h1>Accounts</h1></main>`,
    verify({ pageModel }) {
      const rails = pageModel.nodes.filter(n => n.visualType === "sidebar");
      assert.deepEqual(rails.map(n => [n.rect.top, n.rect.height]), [[0, 800]]);
    },
  },
  ...[360, 720].map(width => ({
    name: `a titled strip above a wide table at ${width}px`,
    html: `<style>
        * { box-sizing:border-box }
        a, button, input { display:block; height:36px; border:0; padding:6px; flex:1 }
        a { background:#223344; color:white }
        h2 { margin:0 0 16px }
      </style><main style="width:${width}px">
        <div style="background:#eee;padding:16px">
          <h2>Users</h2><div style="display:flex;gap:12px">
          ${width > 400 ? '<form><input type="search" aria-label="Search users"></form>' : ""}
          <button>Add user</button><a href="/export">Export</a></div>
        </div><div style="overflow:auto"><div role="grid" style="width:920px;height:120px">Users</div></div>
      </main>`,
    verify({ pageModel }) {
      const bars = pageModel.nodes.filter(n => n.visualType === "toolbar");
      assert.deepEqual(bars.map(n => n.rect.width), [width - 32]);
      assert.equal(pageModel.nodes.find(n => n.type === "heading").parentId, bars[0].parentId);
    },
  })),
  {
    name: "single editable values in cells retain fields without extra forms",
    html: `<table><tr><td><form><label for="q" style="position:absolute;width:1px;height:1px;clip-path:inset(50%);overflow:hidden">Quota</label>
      <input id="q" style="width:80px;height:32px"></form></td>
      <td><form aria-label="Review"><input aria-label="Notes" style="height:32px"></form></td></tr></table>`,
    verify({ pageModel }) {
      assert.deepEqual(pageModel.nodes.filter(n => n.type === "form").map(n => n.name), ["Review"]);
      assert.deepEqual(pageModel.nodes.filter(n => n.type === "text-input").map(n => n.name), ["Quota", "Notes"]);
    },
  },
  {
    name: "a prominent line above a login form names the containing surface",
    html: `<div style="width:360px;padding:24px;border:1px solid #ddd">
      <div style="font:600 20px Arial">Welcome back</div>
      <form style="display:grid;gap:12px;margin-top:16px">
        <input aria-label="Email" style="height:36px">
        <button style="height:36px">Continue</button>
      </form></div>`,
    verify({ pageModel }) {
      assert.deepEqual(pageModel.nodes.filter(n => n.visualType === "panel").map(n => n.name), ["Welcome back"]);
    },
  },
  ...[320, 660].flatMap(width => [true, false].map(painted => ({
    name: `${painted ? "painted" : "plain"} table filter strip in a ${width}px panel`,
    html: `<style>
        * { box-sizing:border-box }
        form { display:flex; flex-wrap:wrap; gap:12px; margin-bottom:16px }
        input,select,button { height:36px; flex:1 }
        input { min-width:260px }
      </style><div class="card" style="width:${width}px;border:1px solid #ddd">
        <div style="padding:8px 12px 0;${painted ? "background:#eee;border-bottom:1px solid #ccc" : ""}">
        <form><input type="search" aria-label="Filter orders">
        <select aria-label="Status"><option>All orders</option></select>
        <button type="button">Export</button></form></div>
        <div role="grid" style="height:120px">Orders</div></div>`,
    verify({ pageModel }) {
      const bar = pageModel.nodes.find(n => n.visualType === "toolbar");
      assert.ok(bar);
      const owner = pageModel.nodes.find(n => n.id === bar.parentId);
      assert.equal(owner.visualType, painted ? "panel-header" : "panel");
      assert.equal(pageModel.nodes.filter(n => n.visualType === "panel").length, 1);
      assert.equal(bar.rect.height, width === 320 ? 84 : 36);
    },
  }))),
];
