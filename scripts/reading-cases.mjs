import assert from "node:assert/strict";

// Each pair changes one CSS declaration while keeping the same markup.
function passportBreadcrumbs(lastInset) {
  return `<style>
    ol { display:flex; list-style:none; margin:0; padding:0 }
    li + li { position:relative; padding-left:20px }
    li + li::before { content:"›"; position:absolute; left:7px }
    li:last-child { padding-left:${lastInset}px }
  </style>
  <nav aria-label="Breadcrumb"><ol>
    <li><a href="/">Home</a></li>
    <li><a href="/travel">Travel and identity</a></li>
    <li><a href="/passports">Passports</a></li>
  </ol></nav>`;
}

function tutorial(codeHeight) {
  return `<article class="lesson" style="overflow:auto;height:112px;width:320px">
    <h2>Updating a counter</h2>
    <pre class="sample" style="width:220px;overflow:auto;max-height:${codeHeight};font:14px/24px monospace"><code><span style="color:#604098">function</span> incrementCounter() {
  setCount(previousCount =&gt; previousCount + 1);
}</code></pre>
    <p>Click the button to update the count.</p>
  </article>`;
}

function docsSidebar(overflow) {
  return `<nav aria-label="Getting started" style="width:176px">
    <a href="/intro">Introduction</a>
    <a class="topic" href="/review" style="display:block;white-space:nowrap;overflow:hidden;text-overflow:${overflow}">
      Request a review from a repository maintainer
    </a>
  </nav>`;
}

export const readingCases = [
  {
    name: "GOV.UK breadcrumb padding reserves space for separators after the first link",
    html: passportBreadcrumbs(20),
  },
  {
    name: "GOV.UK breadcrumb padding drifts between two separated links",
    html: passportBreadcrumbs(32),
    expected: ["component-inconsistency"],
    verify: report => assert.equal(report.analyses.repeatedComponents[0].parentSelector, "ol"),
  },
  {
    name: "React tutorial scrolls vertically while its code scrolls horizontally",
    html: tutorial("none"),
  },
  {
    name: "React tutorial has two nested vertical scroll ranges",
    html: tutorial("48px"),
    expected: ["nested-scroll"],
    verify: report => assert.deepEqual(report.analyses.nestedScroll, [
      { innerSelector: "pre.sample", outerSelector: "article.lesson" },
    ]),
  },
  {
    name: "GitHub Docs inline code uses compact padding within prose",
    html: `<style>code { font:14px/22px monospace; padding:3px 5px; background:#eef1f4 }</style>
      <p>Run <code>git status</code> to inspect your working tree, then read <code>README.md</code>.</p>`,
  },
  {
    name: "React code sample highlights a single source line inside the block",
    html: `<pre style="background:#eee;padding:16px"><code style="display:block;font:16px/24px monospace"><div>const count = 5;</div><div style="background:#ffeebc">return count;</div></code></pre>`,
  },
  {
    name: "block code with a visible boundary still needs padding",
    html: `<code style="display:block;width:180px;font:16px/24px monospace;background:#eee">git status</code>`,
    expected: ["cramped-padding"],
  },
  {
    name: "right-to-left breadcrumbs omit only the leading gutter",
    html: `<nav dir="rtl"><ol style="display:flex;list-style:none">
      <li>واحد</li><li style="padding-right:16px">اثنان</li>
      <li style="padding-right:16px">ثلاثة</li><li style="padding-right:16px">أربعة</li>
    </ol></nav>`,
  },
  {
    name: "GitHub Docs topic link signals truncation with an ellipsis",
    html: docsSidebar("ellipsis"),
    verify: report => assert.deepEqual(report.analyses.truncation.map(entry => entry.type), ["ellipsis"]),
  },
  {
    name: "GitHub Docs topic link silently clips the title",
    html: docsSidebar("clip"),
    expected: ["text-clipped"],
    verify: report => assert.equal(report.analyses.truncation[0].selector, "a.topic"),
  },
  {
    name: "NASA embedded map fallback text is absent from the rendered document",
    html: `<iframe title="Mars map" srcdoc="&lt;p&gt;Mars map&lt;/p&gt;" style="color:#111;background:#111;border:0">
      A map of the Martian surface.
    </iframe>`,
    verify: report => assert.deepEqual(report.analyses.unverifiedContrast, []),
  },
  {
    name: "NASA article headline and summary use line height for separation",
    html: `<article style="max-width:480px"><header>
      <h1 style="margin:0;font:700 32px/48px Arial">Seasons on Mars</h1>
      <p style="margin:0;font:18px/28px Georgia">How the tilt of Mars shapes the seasons in each hemisphere.</p>
    </header><p>Explore the changes in sunlight during a Martian year.</p></article>`,
  },
];
