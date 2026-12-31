import assert from "node:assert/strict";

// Each variant paints the same two columns and puts the controls at the same
// coordinates. Only the DOM ownership of the paint and controls changes.
const styles = `<style>
  * { box-sizing:border-box }
  body { margin:0; height:100vh; position:relative; color:#152535 }
  button { padding:8px 12px; height:36px }
  a { color:#143e62 }
  .tint { position:absolute; inset:0 auto 0 0; width:220px; background:#e2edf6 }
  .paper { position:absolute; inset:0 0 0 220px; background:#f8fafc }
  .links { position:absolute; left:20px; top:24px; display:grid; gap:16px }
  .settings { position:absolute; left:20px; bottom:20px }
  .subject { position:absolute; top:24px; left:24px; margin:0 }
  button.subject { top:96px }
  body > .subject { left:244px }
</style>`;
const links = `<nav class="links"><a href="/inbox">Inbox</a><a href="/sent">Sent mail</a></nav>`;
const settings = '<button class="settings">Preferences</button>';
const content = `<h1 class="subject">Inbox</h1>
  <button class="subject" aria-controls="shortcuts">Toggle shortcuts</button>`;

function one(model, type, name) {
  const matches = model.nodes.filter(node => node.type === type && (!name || node.name === name));
  assert.equal(matches.length, 1, `expected one ${name || type}`);
  return matches[0];
}

function checkColumns({ pageModel: model, visualUnits }) {
  const rail = one(model, "sidebar"), main = one(model, "main-content");
  const toggle = one(model, "button", "Toggle shortcuts");
  for (const [region, left, width, children] of [
    [rail, 0, 220, [one(model, "navigation"), one(model, "button", "Preferences")]],
    [main, 220, 780, [one(model, "heading"), toggle]],
  ]) {
    assert.equal(region.parentId, model.rootId);
    const r = region.rect;
    assert.deepEqual([r.left, r.top, r.width, r.height], [left, 0, width, 800]);
    const unit = visualUnits.find(u => u.uxlyId === region.id);
    assert.deepEqual(unit.rect, r);
    for (const child of children) {
      assert.equal(child.parentId, region.id);
      assert.ok(region.childIds.includes(child.id));
      assert.ok(unit.children.some(u => u.uxlyId === child.id));
    }
  }
  assert.deepEqual(model.relations.filter(edge => edge.type === "controls")
    .map(edge => [edge.from, edge.to]), [[toggle.id, rail.id]]);
}

export const visualRegionCases = [
  {
    name: "buttons floating over a photo belong to their bottom sheet",
    html: styles + `<main style="width:700px;height:800px"><h1>Gallery</h1></main>
      <div style="position:absolute;right:0;top:80px;width:300px;height:540px;background:#dfe3e9"></div>
      <div style="position:fixed;inset:auto 0 0;height:380px;background:#fff;display:flex;
          flex-direction:column;align-items:end;gap:12px;padding:24px">
        <button>Allow</button><button>Decline</button>
      </div>`,
    verify({ pageModel }) {
      assert.equal(pageModel.nodes.filter(n => n.type === "sidebar").length, 0);
    },
  },
  ...[1, 5].map(count => ({
    name: count === 1 ? "a short outline leaves empty space below it" :
      "a stack of wide tools near the edge reads as a sidebar below a masthead",
    html: styles + `<main style="width:720px;padding:100px 24px;height:800px">
      <h1>Workbook</h1></main>
      <aside style="position:absolute;right:16px;top:104px;width:240px;height:${count === 1 ? 640 : 416}px">
        <h2>Resources</h2>
        ${Array.from({ length: count }, (_, n) =>
          `<button style="display:block;width:220px;margin:6px">Resource ${n + 1}</button>`).join("")}
      </aside>`,
    verify({ pageModel }) {
      const rails = pageModel.nodes.filter(n => n.type === "sidebar");
      assert.equal(rails.length, count === 1 ? 0 : 1);
      if (count > 1) assert.equal(rails[0].rect.width, 240);
    },
  })),
  {
    name: "a docked search pane can end halfway down a map",
    html: styles + `<main style="height:100vh;background:#cdedff">
      <div style="position:absolute;top:56px;width:280px;height:400px;padding:12px;background:white">
        <input type="search" aria-label="Search" style="width:246px;height:40px">
        <h2>Places</h2><button>Explore</button>
      </div>
      <button style="position:absolute;top:56px;right:8px">Zoom</button>
    </main>`,
    verify({ pageModel }) {
      const rail = one(pageModel, "sidebar");
      assert.equal(rail.rect.height, 400);
      assert.equal(one(pageModel, "main-content").rect.width, 1000);
      assert.equal(one(pageModel, "search-input").parentId, rail.id);
    },
  },
  {
    name: "inert content can still paint a visible column beside a dialog",
    html: styles + `<div inert>
      <aside class="tint">${links}</aside>
      <main class="paper"><h1>Inbox</h1></main></div>
      <div role="dialog" style="position:fixed;top:300px;left:300px"><button>Dismiss</button></div>`,
    verify({ pageModel }) {
      assert.equal(one(pageModel, "sidebar").rect.width, 220);
      assert.equal(one(pageModel, "button").name, "Dismiss");
      assert.ok(!pageModel.nodes.some(n => n.type === "link"));
    },
  },
  {
    name: "live page removes a control and strips attributes between screenshot passes",
    screenshots: true,
    html: styles + `<div class="tint"><button>Old action</button></div>
      <div class="paper"><h1>Inbox</h1><button>Keep</button></div>
      <script>
        const observer = new MutationObserver(() => {
          observer.disconnect();
          document.querySelector(".tint button").remove();
          document.querySelector(".paper button").removeAttribute("data-uxly-id");
        });
        observer.observe(document.body, {subtree:true, attributes:true, attributeFilter:["data-uxly-id"]});
      </script>`,
    verify({ pageModel }) {
      assert.equal(one(pageModel, "button").name, "Keep");
      assert.ok(one(pageModel, "button").id);
    },
  },
  {
    name: "a fixed decision panel over a separate shade forms a dialog",
    html: `<main><h1>News</h1></main>
      <div style="position:fixed;inset:0;background:rgba(0,0,0,.4)"></div>
      <div style="position:fixed;left:300px;top:270px;width:400px;height:260px;background:white">
        <h2>Preferences</h2><button>Save</button>
      </div>`,
    verify({ pageModel }) {
      const dialog = one(pageModel, "dialog");
      assert.equal(dialog.name, "Preferences");
      assert.equal(one(pageModel, "button").parentId, dialog.id);
    },
  },
  {
    name: "an inline decision card and an undimmed bottom notice leave the page visible",
    html: `<main><div style="margin:auto;width:400px;height:260px;padding:24px;background:#eee">
      <h2>Preferences</h2><button>Save</button></div></main>
      <div role="dialog" style="position:fixed;inset:auto 0 0;height:112px;padding:16px;background:white">
        <h2>News</h2><button>Dismiss</button></div>`,
    verify({ pageModel }) {
      assert.equal(one(pageModel, "dialog").visualType, "bottom-bar");
      assert.equal(one(pageModel, "panel").name, "Preferences");
    },
  },
  {
    name: "a centered reading column remains visible with a closed menu outside the screen",
    html: styles + `<aside style="position:absolute;left:-240px;width:220px;height:780px">
      <nav><a href="/">Hidden menu</a></nav></aside>
      <div style="width:540px;height:1000px;margin:auto;background:#e2edf6;padding:24px">
        <h1>Inbox</h1><p>Messages received today</p></div>`,
    verify({ pageModel }) {
      const main = one(pageModel, "main-content");
      assert.equal(main.rect.left, 230);
      assert.equal(one(pageModel, "heading").parentId, main.id);
      assert.ok(pageModel.nodes.every(n => n.rect.right > 0));
    },
  },
  ...[false, true].map(wrapped => ({
    name: `repeated cards painted by ${wrapped ? "containers" : "pseudo-elements"} group the same visible content`,
    sameView: "Mail and Calendar cards",
    screenshots: true,
    html: styles + `<style>
      body::before, body::after, .tile { position:absolute; top:80px; width:300px; height:180px; background:#e2edf6 }
      body::before, .first { left:80px }
      body::after, .second { left:420px }
      ${wrapped ? "" : 'body::before, body::after { content:""; z-index:0 }'}
      h2, button { margin:0;position:absolute;z-index:1 }
    </style>` + ["Mail", "Calendar"].map((title, i) => {
      const left = wrapped ? 24 : 104 + i * 340;
      const controls = `<h2 style="left:${left}px;top:${wrapped ? 24 : 104}px">${title}</h2>
        <button style="left:${left}px;top:${wrapped ? 96 : 176}px">Open ${title}</button>`;
      return wrapped ? `<div class="tile ${i ? "second" : "first"}">${controls}</div>` : controls;
    }).join(""),
    verify({ pageModel }) {
      const cards = pageModel.nodes.filter(n => n.type === "card");
      assert.deepEqual(cards.map(n => n.name), ["Mail", "Calendar"]);
      for (const card of cards) {
        assert.equal(one(pageModel, "button", "Open " + card.name).parentId, card.id);
        assert.equal(card.rect.width, 300);
        if (!wrapped) assert.match(card.evidence.join(" "), /pixels/);
      }
    },
  })),
  {
    name: "a navigation surface can occupy a whole column without an extra wrapper",
    html: styles + `<nav class="tint"><a href="/">Inbox</a></nav>
      <main class="paper"><h1 class="subject">Mail</h1></main>`,
    verify({ pageModel }) {
      assert.equal(one(pageModel, "navigation").parentId, one(pageModel, "sidebar").id);
      assert.equal(one(pageModel, "main-content").rect.left, 220);
    },
  },
  {
    name: "three equal peer columns with color boundaries are not sidebars",
    screenshots: true,
    html: styles + `<style>body{display:grid;grid-template-columns:repeat(3,1fr)}
      article{background:#e2edf6;padding:20px} article:nth-child(2){background:#fff}</style>` +
      ["Inbox", "Upcoming", "Done"].map(title => `<article><h2>${title}</h2><button>Open</button></article>`).join(""),
    verify({ pageModel }) {
      assert.equal(pageModel.nodes.filter(n => n.type === "sidebar").length, 0);
      assert.equal(pageModel.nodes.filter(n => n.type === "article").length, 3);
    },
  },
  {
    name: "a larger overflowing frame cannot become its own ancestor",
    html: `<div style="border:1px solid;position:relative;width:200px;height:130px;margin:80px">
      <div style="border:1px solid;position:absolute;inset:-20px"><button style="margin:20px;padding:8px">Go</button></div>
      </div>`,
    verify({ pageModel }) {
      const byId = new Map(pageModel.nodes.map(node => [node.id, node]));
      const control = one(pageModel, "button");
      const frames = pageModel.nodes.filter(n => n.type === "panel");
      assert.equal(frames.length, 2);
      assert.ok(frames.some(n => n.id === control.parentId));
      const overflow = frames.find(n => n.extendsParent);
      assert.equal(byId.get(overflow.parentId).parentId, pageModel.rootId);
    },
  },
  {
    name: "nested layers forming a single toolbar do not duplicate it",
    html: `<div role="toolbar" aria-label="Editing"><div class="toolbar" style="display:flex;gap:12px">
      <button style="padding:8px">Undo</button><button style="padding:8px">Redo</button></div></div>`,
    verify({ pageModel }) {
      const tools = one(pageModel, "toolbar");
      assert.equal(tools.name, "Editing");
      assert.equal(tools.childIds.length, 2);
    },
  },
  {
    name: "nested paint and controls form two visual columns",
    sameView: "Inbox columns",
    html: styles + `<aside class="tint" id="shortcuts">${links}${settings}</aside>
      <main class="paper">${content}</main>`,
    verify: checkColumns,
  },
  {
    name: "independent controls belong to the painted columns beneath them",
    sameView: "Inbox columns",
    html: styles + `<div class="tint" id="shortcuts"></div><div class="paper"></div>
      ${links}${settings}${content}`,
    screenshots: true,
    verify: checkColumns,
  },
  {
    name: "a background color boundary alone reveals a rail in the captured pixels",
    html: styles + `<style>body { background:linear-gradient(to right,#e2edf6 220px,#f8fafc 220px) }</style>
      ${links}${settings}${content.replace(' aria-controls="shortcuts"', "")}`,
    screenshots: true,
    verify({ pageModel: model }) {
      const rail = one(model, "sidebar"), title = one(model, "heading");
      assert.match(rail.evidence.join(" "), /pixel/i);
      assert.equal(rail.rect.left, 0);
      assert.ok(Math.abs(rail.rect.width - 220) <= 3);
      assert.equal(one(model, "navigation").parentId, rail.id);
      assert.equal(one(model, "button", "Preferences").parentId, rail.id);
      assert.notEqual(title.parentId, rail.id);
      assert.ok(title.rect.left >= rail.rect.right);
    },
  },
  {
    name: "flush matching surfaces form one rail and preserve references to the lower piece",
    sameView: "Inbox columns",
    html: styles + `<div class="tint" style="bottom:50%">${links}</div>
      <div class="tint" style="top:50%" id="shortcuts">${settings}</div>
      <main class="paper">${content}</main>`,
    verify: checkColumns,
  },
  {
    name: "a visible gap separates two aligned article cards with the same fill",
    html: styles + `<style>article { padding:20px }</style>
      <article class="tint" style="bottom:412px"><h2>Drafts</h2><p>Three unsent messages</p></article>
      <article class="tint" style="top:412px"><h2>Scheduled</h2><p>Two upcoming messages</p></article>`,
    screenshots: true,
    verify({ pageModel: model }) {
      assert.equal(model.nodes.some(node => node.type === "sidebar"), false);
      const cards = model.nodes.filter(node => ["article", "card"].includes(node.type))
        .sort((a, b) => a.rect.top - b.rect.top);
      assert.equal(cards.length, 2);
      assert.equal(cards[1].rect.top - cards[0].rect.bottom, 24);
    },
  },
  {
    name: "matching paint on opposite sides leaves two independent rails",
    html: styles + `<div class="tint" style="width:180px">${links}</div>
      <main class="paper" style="inset:0 180px"><h1 class="subject">Inbox</h1></main>
      <div class="tint" style="width:180px;left:auto;right:0">${settings}</div>`,
    verify({ pageModel: model }) {
      const rails = model.nodes.filter(node => node.type === "sidebar").sort((a, b) => a.rect.left - b.rect.left);
      assert.deepEqual(rails.map(node => node.rect.left), [0, 820]);
      assert.equal(one(model, "navigation").parentId, rails[0].id);
      assert.equal(one(model, "button").parentId, rails[1].id);
    },
  },
  {
    name: "a short full-width announcement is not a side rail",
    html: styles + `<aside style="background:#e2edf6;padding:20px">Maintenance starts at midnight.</aside>
      <main style="padding:24px"><h1>Inbox</h1></main>`,
    verify({ pageModel: model }) {
      assert.equal(model.nodes.some(node => node.type === "sidebar"), false);
      one(model, "main-content");
    },
  },
  {
    name: "a painted application shell does not duplicate its nested main region",
    html: styles + `<div style="background:#f8fafc;height:100vh">
      <header style="height:64px;padding:20px">Mail</header>
      <div><main style="height:calc(100vh - 64px);padding:24px"><h1>Inbox</h1></main></div>
    </div>`,
    verify({ pageModel: model }) {
      const main = one(model, "main-content");
      assert.deepEqual([main.rect.top, main.rect.height], [64, 736]);
      assert.equal(one(model, "header").parentId, model.rootId);
      assert.ok(model.nodes.every(n => n.type !== "panel"));
      assert.equal(one(model, "heading").parentId, main.id);
    },
  },
];
