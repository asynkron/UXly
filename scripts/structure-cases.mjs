import assert from "node:assert/strict";

function advisory(category, count) {
  return report => {
    const matches = report.analyses.structure.issues.filter(issue => issue.category === category);
    assert.equal(matches.length, count, JSON.stringify(matches));
    assert.equal(report.findings.filter(f => f.category === category).length, count);
    for (const issue of matches) {
      assert.equal(issue.severity, "info");
      assert.ok(report.pageModel.nodes.some(node => node.id === issue.componentId));
    }
  };
}

const table = '<div role="grid" id="orders" style="height:84px">Orders</div>';
const pagination = '<nav aria-label="Pagination" aria-controls="orders"><button>Next page</button></nav>';
const search = '<input type="search" aria-label="Find order" aria-controls="orders">';
const panel = (content, tag = "section") => `<${tag} class="panel" style="border:1px solid #444;padding:16px;margin:12px 0">${content}</${tag}>`;

function panels(positions, tags = []) {
  // CSS changes the rendered order without changing DOM order.
  return `<main><style>.panel{display:flex;flex-direction:column;gap:12px}</style>
    ${positions.map((position, i) => panel(`
      <div role="toolbar" style="order:${position === "above" ? 0 : 1}"><button>Export</button></div>
      <div role="grid" style="height:48px">Table ${i + 1}</div>`, tags[i])).join("")}</main>`;
}

function dialog(groups) {
  return `<div role="dialog" aria-label="Actions">
    ${groups.map(count => `<form style="display:flex;gap:12px;margin-bottom:12px">
      ${["Save", "Publish", "Share"].slice(0, count).map(name =>
        `<button class="primary" style="padding:10px;border:none;background:#134185;color:white">${name}</button>`
      ).join("")}</form>`).join("")}</div>`;
}

export const structureCases = [
  {
    name: "identical panel layouts are peers across section, article and generic markup",
    html: panels(["above", "above", "below", "above"], ["section", "article", "div", "section"]),
    verify(report) {
      advisory("toolbar-placement-outlier", 1)(report);
      assert.equal(report.analyses.structure.patterns[0].sampleSize, 4);
      assert.doesNotMatch(report.analyses.structure.issues[0].message, /div\.panel|article\.panel/);
    },
  },
  {
    name: "one panel reverses its toolbar in CSS relative to three peers",
    html: panels(["above", "above", "below", "above"]),
    verify(report) {
      advisory("toolbar-placement-outlier", 1)(report);
      const [pattern] = report.analyses.structure.patterns;
      assert.equal(pattern.sampleSize, 4);
      assert.equal(pattern.position, "above");
      assert.equal(pattern.supportingIds.length, 3);
      const [issue] = report.analyses.structure.issues;
      assert.deepEqual(pattern.outlierIds, [issue.componentId]);
      assert.equal(issue.actual, "below");
    },
  },
  {
    name: "a balanced split in toolbar positions establishes no convention",
    html: panels(["above", "below", "above", "below"]),
    verify: report => assert.deepEqual(report.analyses.structure, { patterns: [], issues: [] }),
  },
  {
    name: "two matching panels cannot establish a toolbar convention",
    html: panels(["above", "above", "below"]),
    verify: report => assert.deepEqual(report.analyses.structure, { patterns: [], issues: [] }),
  },
  {
    name: "a uniform toolbar position below tables is a learned convention",
    html: panels(["below", "below", "below"]),
    verify(report) {
      assert.equal(report.analyses.structure.patterns[0].position, "below");
      assert.deepEqual(report.analyses.structure.issues, []);
    },
  },
  ...[
    ["linked pagination above a table", pagination + table, 1],
    ["linked pagination below a table", table + pagination, 0],
    ["a second pager below the table", pagination + table + pagination, 0],
    ["an unlinked pager below the table", pagination + table + pagination.replace(' aria-controls="orders"', ""), 0],
    ["nearby pagination without a controls relationship", pagination.replace(' aria-controls="orders"', "") + table, 0],
  ].map(([name, content, count]) => ({
    name, html: panel(content), verify: advisory("pagination-before-table", count),
  })),
  ...[
    ["search controls a table from outside its panel", search + panel(table), 1],
    ["search shares a panel with its table", panel(search + table), 0],
    ["a nearby unrelated search has no explicit target", search.replace(' aria-controls="orders"', "") + panel(table), 0],
    ["shared search for two tables", search.replace('"orders"', '"orders users"') + panel(table) +
      panel(table.replace('"orders"', '"users"')), 0],
  ].map(([name, html, count]) => ({
    name, html, verify: advisory("detached-table-search", count),
  })),
  {
    name: "three primary actions share one dialog action row",
    html: dialog([3]),
    verify: advisory("competing-primary-actions", 1),
  },
  {
    name: "separate forms have independent primary actions in one dialog",
    html: dialog([1, 1, 1]),
    verify: advisory("competing-primary-actions", 0),
  },
];
