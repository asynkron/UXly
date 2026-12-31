import assert from "node:assert/strict";

const styles = `<style>
  body { margin:0 }
  nav { display:flex; align-items:center; justify-content:space-between; height:56px }
  a { color:#143e62 }
  main { height:400px }
  h1 { margin:0 }
</style>`;
const nav = `<nav><a href="/">Home</a><a href="/news">News</a><a href="/help">Help</a></nav>`;
const main = "<main><h1>Stories</h1></main>";
const bars = model => model.nodes.filter(n => n.visualType === "header" || n.visualType === "top-bar");

export const visualHeaderCases = [
  ...[0, 180].map(space => ({
    name: `wide navigation doubles as the masthead after ${space}px of leading space`,
    html: styles + `<div style="height:${space}px"></div>` + nav + main,
    verify({ pageModel }) {
      const match = bars(pageModel);
      assert.equal(match.length, 1);
      assert.equal(match[0].type, "navigation");
      assert.equal(match[0].purpose, "global-navigation");
      assert.equal(match[0].childIds.length, 3);
    },
  })),
  {
    name: "a notice with a title can precede a navigation row on its own surface",
    html: styles + '<div role="alert" style="display:flow-root"><h2>Maintenance tonight</h2></div>' +
      '<div style="background:#eee">' + nav + '</div>' + main,
    verify({ pageModel }) {
      const match = bars(pageModel);
      assert.equal(match.length, 1);
      assert.equal(match[0].type, "navigation");
      assert.equal(match[0].rect.height, 56);
    },
  },
  {
    name: "a painted page frame keeps its masthead and navigation distinct",
    html: styles + `<div style="width:92%;margin:auto;background:#eee;min-height:100vh">
      <header>${nav}</header>${main}</div>`,
    verify({ pageModel }) {
      const match = bars(pageModel);
      assert.equal(match.length, 1);
      assert.equal(match[0].type, "header");
      assert.equal(pageModel.nodes.find(n => n.type === "navigation").parentId, match[0].id);
    },
  },
  {
    name: "separate links above the main area form a single top bar",
    html: styles + `<style>body{display:grid;grid-template-columns:1fr auto auto;gap:16px}
      a{padding:10px} main{grid-column:1/-1}</style>
      <a href="/">Home</a><a href="/jobs">Jobs</a><a href="/join">Join</a>` + main,
    verify({ pageModel }) {
      const match = bars(pageModel);
      assert.equal(match.length, 1);
      assert.equal(match[0].type, "top-bar");
      assert.equal(match[0].parentId, pageModel.rootId);
      assert.equal(match[0].childIds.length, 3);
      assert.equal(match[0].rect.bottom, pageModel.nodes.find(n => n.type === "main-content").rect.top);
      for (const link of pageModel.nodes.filter(n => n.type === "link")) assert.equal(link.parentId, match[0].id);
    },
  },
  ...[
    ["local navigation following a page title", "<h1>Languages</h1>" + nav + main],
    ["a centered cluster of links", "<style>nav{justify-content:center;gap:24px}</style>" + nav + main],
    ["a hero with its own navigation", `<main><h1>Start here</h1>${nav}</main>`],
  ].map(([name, html]) => ({
    name: name + " is not a site masthead",
    html: styles + html,
    verify: ({ pageModel }) => assert.deepEqual(bars(pageModel), []),
  })),
];
