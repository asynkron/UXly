import assert from "node:assert/strict";

const icon = '<svg aria-hidden="true" width="16" height="16"><circle cx="7" cy="7" r="5"/></svg>';
const fields = report => report.pageModel.nodes.filter(n => n.visualType === "search-input");

export const visualSearchCases = [
  {
    name: "a compact search action can sit on a separate layer of a query box",
    html: `<input type="text" style="width:320px;height:40px;padding-left:44px" aria-label="Keywords">
      <button style="position:absolute;left:42px;top:43px;width:40px;height:40px" aria-label="Search">${icon}</button>`,
    verify(report) {
      assert.equal(fields(report).length, 1);
      assert.equal(fields(report)[0].name, "Keywords");
    },
  },
  {
    name: "an inset prompt and keyboard shortcut mark a search opener in a compact bar",
    html: `<button style="display:flex;justify-content:space-between;width:160px;height:36px">
      Search… <kbd>⌘K</kbd></button>`,
    verify(report) {
      assert.equal(fields(report).length, 1);
      assert.equal(fields(report)[0].type, "button");
    },
  },
  {
    name: "search suggestions can be served by an input or a narrow textarea combobox",
    html: `<form role="search"><input role="combobox" aria-label="Ange sökord"
      style="width:200px;height:42px" value="PRIVATE_QUERY"></form>
      <textarea role="combobox" aria-label="Sök med förslag" style="width:126px;height:32px">PRIVATE_QUERY</textarea>`,
    verify(report) {
      assert.equal(fields(report).length, 2);
      for (const field of fields(report)) {
        assert.equal(field.type, "search-input");
        assert.equal(field.purpose, "search");
        assert.ok(field.evidence.includes("role=combobox"));
      }
      assert.ok(!JSON.stringify(report.pageModel).includes("PRIVATE_QUERY"));
    },
  },
  {
    name: "short query editors use the label, prompt or keyboard hint",
    html: `<style>textarea,input { display:block;width:360px;height:44px;margin:12px }</style>
      <textarea aria-label="Search"></textarea>
      <input aria-label="Keywords" placeholder="Search here">
      <input aria-label="Products" enterkeyhint="search">
      <input aria-label="Archive" type="search">`,
    verify(report) {
      assert.deepEqual(fields(report).map(n => n.name), ["Search", "Keywords", "Products", "Archive"]);
      assert.equal(fields(report).at(-1).confidence, "high");
    },
  },
  {
    name: "a query editor fills the row beside a compact compute action",
    html: `<form style="display:flex;align-items:center;width:360px;gap:6px">
      <textarea aria-label="Input field" style="width:312px;height:54px"></textarea>
      <button style="width:28px;height:28px;padding:0" aria-label="Compute input">${icon}</button></form>`,
    verify(report) {
      assert.equal(fields(report).length, 1);
      assert.equal(fields(report)[0].type, "search-input");
    },
  },
  {
    name: "a field-shaped search opener looks like a search input and operates as a button",
    html: `<div style="width:326px;padding:8px 12px;border-radius:20px;background:#eee">
      <button style="display:flex;width:100%;height:28px;background:transparent;border:0">
        ${icon}Search the web</button></div>`,
    verify(report) {
      assert.equal(fields(report).length, 1);
      assert.equal(fields(report)[0].type, "button");
      assert.equal(fields(report)[0].purpose, "search");
    },
  },
  {
    name: "compact search controls, icons and centered calls to action stay buttons",
    html: `<style>button { display:flex;align-items:center;margin:8px;height:36px }</style>
      <button style="width:120px">${icon}Search</button>
      <button style="width:320px" aria-label="Search">${icon}</button>
      <button style="width:320px;justify-content:center">Search</button>
      <form><button style="width:320px">Search</button></form>`,
    verify(report) {
      assert.equal(fields(report).length, 0);
      assert.equal(report.pageModel.nodes.filter(n => n.type === "button" && n.visualType === "button").length, 4);
    },
  },
  {
    name: "ordinary dropdowns, subscription fields and multiline editors keep their roles",
    html: `<style>select,input,textarea { display:block;width:320px;height:36px;margin:12px }</style>
      <input role="combobox" aria-label="City">
      <select aria-label="Search scope"><option>All</option></select>
      <input type="email" aria-label="Search alerts">
      <textarea aria-label="Search notes" style="height:140px"></textarea>`,
    verify(report) {
      assert.equal(fields(report).length, 0);
      assert.equal(report.pageModel.nodes.filter(n => n.type === "dropdown").length, 2);
    },
  },
];
