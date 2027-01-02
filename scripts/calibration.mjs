import assert from "node:assert/strict";
import { analyzePage, settleDocument } from "../lib/analyze-page.mjs";
import { readingCases } from "./reading-cases.mjs";
import { commerceCases } from "./commerce-cases.mjs";
import { hierarchyCases } from "./hierarchy-cases.mjs";
import { interactionCases } from "./interaction-cases.mjs";
import { responsiveCases } from "./responsive-cases.mjs";
import { visualRegionCases } from "./visual-region-cases.mjs";
import { visualPaddingCases } from "./visual-padding-cases.mjs";
import { visualControlCases } from "./visual-control-cases.mjs";
import { visualSearchCases } from "./visual-search-cases.mjs";
import { visualHeaderCases } from "./visual-header-cases.mjs";
import { tableToolbarCases } from "./table-toolbar-cases.mjs";
import { segmentedCases } from "./segmented-cases.mjs";
import { clampCases } from "./clamp-cases.mjs";
import { tableSpacingCases } from "./table-spacing-cases.mjs";
import { frameworkCases } from "./framework-cases.mjs";
import { checkPageModel } from "./check-page-model.mjs";
import { pageModelCases } from "./page-model-cases.mjs";
import { structureCases } from "./structure-cases.mjs";
import { scoringCases } from "./scoring-cases.mjs";

// Small, offline reproductions of layouts from the live-site review. Keep
// controls with real defects alongside the clean cases so silence cannot pass.
const fixtures = [
  ...visualPaddingCases,
  ...pageModelCases,
  ...tableToolbarCases,
  ...segmentedCases,
  ...clampCases,
  ...tableSpacingCases,
  ...frameworkCases,
  ...visualControlCases,
  ...visualSearchCases,
  ...visualHeaderCases,
  ...visualRegionCases,
  ...structureCases,
  ...scoringCases,
  ...hierarchyCases,
  ...interactionCases,
  ...responsiveCases,
  {
    name: "frequency inventories include singletons and separate the viewport from the page",
    html: `<main><h1>Title</h1><a href="/">Details</a>
      <div aria-hidden="true"><button>Hidden example</button></div>
      <div style="margin-top:1100px"><button style="padding:10px">Tail</button></div></main>`,
    verify(report) {
      const { page, viewport } = report.analyses.frequencies;
      assert.equal(page.tags.button, 1);
      assert.equal(page.tags.a, 1);
      assert.equal(page.headingGroups.h1, 1);
      assert.equal(viewport.tags.button, undefined);
      assert.equal(viewport.headingGroups.h1, 1);
    },
  },
  ...[false, true].map(screenshots => ({
    name: `WCAG large text uses point thresholds in ${screenshots ? "masked" : "DOM"} contrast`,
    screenshots,
    html: `<style>p{color:#888}</style>
      <div><p class="regular" style="font-size:20px">Regular text</p></div>
      <section><p class="bold" style="font-weight:bold">Bold text</p></section>
      <article><p style="font-size:18pt">Large regular text</p></article>
      <aside><p style="font:bold 14pt Arial">Large bold text</p></aside>`,
    expected: ["low-contrast", "low-contrast"],
    verify: report => assert.deepEqual(report.analyses.contrast.map(c => [c.selector, c.required]),
      [["p.regular", 4.5], ["p.bold", 4.5]]),
  })),
  {
    name: "form names require real references and allow image submit text",
    html: `<span id="label">Search</span><input aria-labelledby="label">
      <input class="missing" aria-labelledby="absent">
      <input type="image" alt="Search" width="60" height="32"
        src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='60' height='32'/%3E">`,
    expected: ["missing-label"],
    verify: report => assert.equal(report.analyses.labels[0].selector, "input.missing"),
  },
  {
    name: "a changing digit is unverified while stable white on white still fails",
    screenshots: true,
    html: `<p class="stable" style="color:white">Invisible <span class="clock">00:00</span></p>
      <script>const clock = document.querySelector(".clock");
        new MutationObserver((changes, observer) => {
          observer.disconnect();
          clock.textContent = "00:01";
        }).observe(clock, { attributes:true, attributeFilter:["style"] });</script>`,
    expected: ["low-contrast"],
    verify(report) {
      assert.deepEqual(report.analyses.unverifiedContrast, ["span.clock"]);
      assert.equal(report.analyses.contrast[0].selector, "p.stable");
    },
  },
  ...readingCases,
  ...commerceCases,
  {
    name: "independent heading and button styles",
    html: `<section class="hero"><h2 style="font: bold 48px Arial">Welcome</h2>
      <button style="background:#123456;color:white">Join</button></section>
      <section class="products"><h2 style="font: 24px Georgia">Products</h2>
      <button style="background:#123457;color:white">Buy</button></section>`,
  },
  {
    name: "drift in repeated card headings",
    html: `<div><article><h2>One</h2></article><article><h2 style="font-size:21px">Two</h2></article></div>`,
    expected: ["heading-inconsistency"],
  },
  {
    name: "hidden descendants and inactive theme",
    html: `<style>:root { --color-primary:#315dbb; --color-accent:#990066 }
      .inactive { --surface-a:#fff; --surface-b:#fafafa; --surface-c:#222 }</style>
      <div style="opacity:0"><input><p style="color:#eee">Hidden</p></div>
      <main><p>Visible content</p></main>`,
  },
  {
    name: "monochrome brand with semantic status colors",
    html: `<style>:root { --primary:#00396b; --accent:#097fe8; --secondary:#005bab;
      --warning:#f98352; --error:#f00; --success:#0a6 }</style><p>Home</p>`,
    verify: report => assert.equal(report.analyses.palette.bestStrategy, "monochromatic"),
  },
  {
    name: "overlaid headline layers",
    html: `<div style="display:grid"><h1 style="grid-area:1/1;color:#005">Build</h1>
      <h1 style="grid-area:1/1;color:#058">Build</h1></div>`,
  },
  {
    name: "monospace label among navigation links",
    html: `<nav><a href="/">Build</a> <a href="/">Learn</a> <a href="/">Team</a>
      <a href="/" style="font-family:monospace">CLI</a></nav>`,
  },
  {
    name: "transparent text fill needs pixel evidence",
    html: `<div style="background:linear-gradient(black,navy);background-clip:text;
      -webkit-text-fill-color:transparent;color:white">Gradient headline</div>`,
    verify: report => assert.deepEqual(report.analyses.unverifiedContrast, ["div"]),
  },
  {
    name: "DOM fallback distinguishes a gradient from a solid background",
    html: `<p class="image" style="color:white;background:linear-gradient(black,navy)">Title</p>
      <p class="opaque" style="color:white;background:white">Invisible</p>`,
    expected: ["low-contrast"],
    verify(report) {
      assert.deepEqual(report.analyses.unverifiedContrast, ["p.image"]);
      assert.equal(report.analyses.contrast[0].selector, "p.opaque");
    },
  },
  {
    name: "decorative mockups and focusable controls",
    html: `<div aria-hidden="true">
      <div><span>Type</span><span>Name</span><span>Details</span><span style="padding-left:16px">Value</span></div>
      <input tabindex="-1"><input class="reachable"></div>`,
    expected: ["missing-label"],
    verify: report => assert.deepEqual(report.analyses.labels.map(entry => entry.selector), ["input.reachable"]),
  },
  {
    name: "stacking parent and click-through decoration",
    html: `<nav style="position:relative;z-index:500">
      <button style="position:relative;z-index:1;padding:8px">Menu</button>
      <div style="position:absolute;inset:0;pointer-events:none;z-index:2"></div></nav>`,
  },
  {
    name: "separated small targets",
    html: `<style>button { width:20px; height:20px; padding:0 }</style>
      <div style="display:flex;gap:4px"><button>A</button><button>B</button></div>`,
  },
  {
    name: "single line and centered content",
    html: `<div style="font:16px/18px Arial;padding:12px">One line</div>
      <div style="display:flex;align-items:center;background:#eee;height:52px;padding:0 16px">
      <span>Centered label</span></div>`,
  },
  {
    name: "horizontal code scroller inside overflow wrapper",
    html: `<div style="overflow-x:hidden"><pre style="overflow:auto;width:80px">const example = 'some code';</pre></div>`,
  },
  {
    name: "independent icon rows with the same class",
    html: [16, 24].map(size => `<div class="tools">${["Add", "Edit"].map(label =>
      `<button style="display:inline-flex;align-items:center;padding:8px">
        <svg width="${size}" height="${size}"><circle cx="8" cy="8" r="6"/></svg>
        <span>${label}</span></button>`).join("")}</div>`).join(""),
  },
  {
    name: "variable length navigation columns",
    html: `<footer style="display:flex;gap:40px">
      <div><a href="/">About</a></div>
      <div><a href="/">Contact</a><br><a href="/">Team</a></div>
      <div><a href="/">Design<br>resources</a></div></footer>`,
  },
  {
    name: "chart geometry and serialization",
    html: `<svg class="chart" width="300" height="180">
      <rect x="10" width="10" height="20"/><rect x="30" width="10" height="60"/>
      <rect x="50" width="10" height="100"/></svg>`,
    verify: report => assert.equal(report.analyses.charts.length, 1),
  },
  {
    name: "masked glyphs either side of the contrast threshold",
    screenshots: true,
    html: `<p style="color:#767676">Passing normal text</p>
      <p class="failing" style="color:#777">Failing normal text</p>
      <a style="display:inline-block;font:17px Arial;color:white;background:#0071e3;padding:10px 20px">Learn more</a>`,
    expected: ["low-contrast"],
    verify(report) {
      assert.equal(report.contrastCoverage.maskedElements, 3);
      assert.deepEqual(report.analyses.contrast.map(entry => entry.selector), ["p.failing"]);
    },
  },
];

// Compare what the screen communicates. Source IDs, selectors, implementation
// details and confidence may differ for identical visual arrangements.
function visualTree({ nodes, rootId, relations }) {
  const index = new Map(nodes.map(node => [node.id, node]));
  const paths = new Map();
  function visit(id, path) {
    paths.set(id, path);
    const { visualType, name, purpose, rect, childIds } = index.get(id);
    return { visualType, name, purpose, rect, children: childIds.map((child, i) => visit(child, path + "/" + i)) };
  }
  const tree = visit(rootId, "");
  const links = relations.map(r => [paths.get(r.from), r.type, paths.get(r.to)]).sort();
  return { tree, links };
}

export async function testCalibration(cdp, sessionId) {
  await cdp.send("Page.navigate", { url: "about:blank" }, sessionId);
  const { frameTree } = await cdp.send("Page.getFrameTree", {}, sessionId);
  const standard = { width: 1000, height: 800, mobile: false };
  let current = standard;
  const views = new Map();
  for (const { name, html, screenshots = false, sameView, expected = [], verify, viewport = standard } of fixtures) {
    if (viewport !== current) {
      // Replacing markup alone can retain a previous page's mobile scale.
      await cdp.send("Page.navigate", { url: "about:blank" }, sessionId);
      await cdp.send("Emulation.setDeviceMetricsOverride", { deviceScaleFactor: 1, ...viewport }, sessionId);
      current = viewport;
    }
    await cdp.send("Page.setDocumentContent", {
      frameId: frameTree.frame.id,
      html: `<!doctype html><style>body{margin:40px;background:white;color:#111;font:16px/1.5 Arial}</style>${html}`,
    }, sessionId);
    await settleDocument(cdp, sessionId, 0);
    let capture;
    const report = await analyzePage(cdp, sessionId, {
      screenshots: screenshots || !!sameView,
      onScreenshot: png => { capture = png; },
    });
    assert.deepEqual(checkPageModel(report), [], name);
    if (sameView) {
      const current = visualTree(report.pageModel);
      const reference = views.get(sameView);
      assert.ok(capture);
      if (reference) {
        assert.ok(capture === reference.capture, sameView + " should render identical pixels");
        assert.deepEqual(current, reference.tree, sameView + " should yield identical visual structure");
      } else views.set(sameView, { capture, tree: current });
    }
    const problems = report.findings.filter(f => f.severity !== "info");
    assert.deepEqual(problems.map(f => f.category), expected, `${name}: ${JSON.stringify(problems)}`);
    verify?.(report);
    console.log(`PASS ${name}`);
  }
}
