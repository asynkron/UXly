import assert from "node:assert/strict";

function inspect(report) {
  const { version, rootId, nodes, relations } = report.pageModel;
  assert.equal(version, 1);
  assert.equal(rootId, "page");
  const index = new Map(nodes.map(node => [node.id, node]));
  assert.equal(index.size, nodes.length, "duplicate model ID");
  assert.equal(index.get(rootId).type, "page");
  const seen = new Set();
  const counts = {};
  function visit(id, parentId) {
    const node = index.get(id);
    assert.ok(node && !seen.has(id), `missing or repeated child ${id}`);
    seen.add(id);
    assert.equal(node.parentId, parentId);
    if (id !== rootId) {
      counts[node.type] = (counts[node.type] || 0) + 1;
      assert.ok(node.rect.width > 0 && node.rect.height > 0);
      assert.ok(["high", "medium", "low"].includes(node.confidence));
      assert.ok(node.evidence.length && node.evidence.every(reason => typeof reason === "string" && reason));
    }
    for (const child of node.childIds) visit(child, id);
  }
  visit(rootId, null);
  assert.equal(seen.size, nodes.length, "unreachable model node");
  assert.deepEqual(report.summary.componentCounts, counts);
  for (const edge of relations) {
    assert.ok(index.has(edge.from) && index.has(edge.to), `dangling ${edge.type} relation`);
  }
  function one(type) {
    const matches = nodes.filter(node => node.type === type);
    assert.equal(matches.length, 1, `expected a single ${type}`);
    return matches[0];
  }
  function linked(from, type, to) {
    const a = one(from), b = one(to);
    assert.ok(relations.some(r => r.type === type && r.from === a.id && r.to === b.id),
      `missing relation: ${from} ${type} ${to}`);
  }
  return { one, linked };
}

export const pageModelCases = [
  {
    name: "unmarked layout columns stay separate from the surrounding shell",
    html: `<style>body{margin:0} .shell{display:grid;grid-template-columns:220px 1fr;height:100vh}</style>
      <div class="shell">
        <div><h2>Resources</h2><nav><a href="/">Start</a></nav></div>
        <div><h1>Overview</h1><div class="toolbar"><button>Download</button></div></div>
      </div>`,
    verify(report) {
      const { one } = inspect(report);
      assert.equal(one("sidebar").parentId, "page");
      assert.equal(one("main-content").parentId, "page");
      assert.equal(one("main-content").confidence, "low");
      assert.equal(one("toolbar").parentId, one("main-content").id);
      assert.equal(one("toolbar").confidence, "medium");
      assert.equal(one("main-content").previousSibling.id, one("sidebar").id);
      assert.equal(one("main-content").previousSibling.overlapArea, 0);
    },
  },
  {
    name: "a header can have a brand, global navigation and an account menu trigger",
    html: `<header><a class="brand-logo" href="/">Orders</a>
      <nav><a href="/news">News</a></nav>
      <button class="user-menu" aria-haspopup="menu">Account</button></header>`,
    verify(report) {
      const { one } = inspect(report);
      assert.equal(one("navigation").purpose, "global-navigation");
      assert.equal(one("button").purpose, "user-menu");
      assert.equal(report.pageModel.nodes.find(n => n.purpose === "logo").name, "Orders");
    },
  },
  {
    name: "hidden label text can name a control without adding a hidden node",
    html: `<span hidden id="name">Search orders</span><input type="search" aria-labelledby="name">
      <div class="toolbar"><button aria-hidden="true">Decorative</button></div>`,
    verify(report) {
      const { one } = inspect(report);
      assert.equal(one("search-input").name, "Search orders");
      assert.equal(report.pageModel.nodes.length, 2);
      assert.deepEqual(report.pageModel.relations, []);
    },
  },
  {
    name: "identical selectors map to separate components after pixel refinement",
    screenshots: true,
    html: `<section><p style="color:#aaa">First</p></section><section><p style="color:#aaa">Second</p></section>`,
    expected: ["low-contrast", "low-contrast"],
    verify(report) {
      inspect(report);
      const ids = report.pageModel.nodes.filter(n => n.type === "section").map(n => n.id);
      assert.equal(ids.length, 2);
      assert.deepEqual(report.findings.filter(f => f.category === "low-contrast").map(f => f.componentId), ids);
    },
  },
  {
    name: "navigation and toolbar keep their enclosing sidebar and main content roles intact",
    html: `<style>body{display:grid;grid-template-columns:220px 1fr;height:100vh;margin:0}</style>
      <aside><nav><a href="/home">Home</a></nav></aside>
      <main><div><div role="toolbar" aria-label="Customers">
        <button>New customer</button><button>Export</button>
      </div></div></main>`,
    verify(report) {
      const { one } = inspect(report);
      for (const [outer, inner] of [["sidebar", "navigation"], ["main-content", "toolbar"]]) {
        assert.equal(one(inner).parentId, one(outer).id);
        const unit = report.visualUnits.find(u => u.uxlyId === one(outer).id);
        assert.equal(unit.type, outer);
        assert.ok(unit.children.some(u => u.uxlyId === one(inner).id && u.type === inner));
      }
      assert.equal(one("toolbar").name, "Customers");
      assert.equal(report.summary.componentCounts.button, 2);
    },
  },
  {
    name: "unpainted named panels can own controls without triggering nested border warnings",
    html: `<div class="panel"><h2>Files</h2><div class="card"><h3>Report</h3>
      <button style="padding:8px">Open</button></div></div>`,
    verify(report) {
      const { one } = inspect(report);
      assert.equal(one("panel").name, "Files");
      assert.equal(one("card").parentId, one("panel").id);
      assert.equal(one("button").parentId, one("card").id);
      assert.equal(one("card").surface, undefined);
      assert.deepEqual(report.analyses.nestedPanels, []);
    },
  },
  {
    name: "a named panel connects a label, search input and controlled table",
    screenshots: true,
    html: `<section aria-labelledby="customers" style="border:1px solid #444;padding:20px">
      <h2 id="customers">Customers</h2>
      <label for="q">Find</label> <input id="q" type="search" aria-controls="results missing">
      <table id="results"><tr><th>Company</th></tr><tr><td>Acme</td></tr></table>
    </section>`,
    verify(report) {
      const { one, linked } = inspect(report);
      assert.equal(one("section").visualType, "panel");
      assert.equal(one("section").surface.border, true);
      assert.equal(one("section").name, "Customers");
      linked("heading", "labels", "section");
      linked("label", "labels", "search-input");
      linked("search-input", "controls", "table");
    },
  },
  {
    name: "external form ownership and ARIA descriptions stay distinct from physical containment",
    html: `<form id="order"><h2 id="help">Choose a delivery address</h2>
      <select aria-label="City"><option>Lund</option></select></form>
      <input form="order" aria-label="Street" aria-describedby="help">
      <div role="checkbox" aria-checked="false" tabindex="0">Express</div>`,
    verify(report) {
      const { one, linked } = inspect(report);
      assert.equal(one("dropdown").parentId, one("form").id);
      assert.notEqual(one("text-input").parentId, one("form").id);
      linked("text-input", "belongs-to", "form");
      linked("heading", "describes", "text-input");
      one("checkbox");
    },
  },
  {
    name: "an overflowing control still belongs to the toolbar through a plain wrapper",
    html: `<div role="toolbar" style="width:160px;overflow:auto">
      <div><button style="width:220px;padding:12px">Choose version</button></div></div>`,
    verify(report) {
      const { one } = inspect(report);
      assert.ok(one("button").rect.right > one("toolbar").rect.right);
      assert.equal(one("button").extendsParent, true);
      assert.equal(one("button").parentId, one("toolbar").id);
    },
  },
  {
    name: "the model excludes inactive subtrees and keeps field values and edits private",
    html: `<main><input aria-label="Name" value="private-name">
      <textarea aria-label="Notes">private-notes</textarea>
      <div role="textbox" contenteditable aria-label="Comment"><span>private-edit</span></div>
      <div inert><button>Inactive</button></div><div hidden><button>Hidden</button></div>
      <div aria-hidden="true"><button>Decoration</button></div></main>`,
    verify(report) {
      inspect(report);
      assert.ok(report.pageModel.nodes.some(node => node.type === "text-input"));
      assert.equal(report.summary.componentCounts.button, undefined);
      assert.doesNotMatch(JSON.stringify(report.pageModel), /private-/);
    },
  },
];
