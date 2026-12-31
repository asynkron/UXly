import assert from "node:assert/strict";

function inlineLink(color, underline) {
  return `<p style="color:black">Read about <a href="/news" style="color:${color};text-decoration:${underline}">air conditioning</a> in the report.</p>`;
}

function actions(nextColor, separate = false) {
  const tag = separate ? "form" : "div";
  return `<div style="display:flex;align-items:center;gap:32px">
    <${tag}><a style="color:${nextColor}">Next</a></${tag}>
    <${tag}><button style="width:160px;height:40px;border:none;background:#1253ac;color:white">Cancel</button></${tag}>
  </div>`;
}

const icon = '<svg width="24" height="24" aria-hidden="true"><circle cx="12" cy="12" r="10"/></svg>';
const imageLink = alt => `<a href="/story"><img alt="${alt}" width="48" height="24"
  src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='48' height='24'%3E%3Cpath d='M0 0h48v24H0z'/%3E%3C/svg%3E"></a>`;

function reports({ prefix = "Quarterly report", destination = "second", marker = "", suffix = "June" } = {}) {
  return `<style>
    nav { display:grid; gap:12px }
    a { display:flex; align-items:center; width:150px; height:36px; color:#123; text-decoration:none }
    span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font:16px monospace }
    i { flex:none; width:12px; height:12px; margin-right:8px; background:#123 }
  </style><nav>
    <a href="/first"><i></i><span>Quarterly report January</span></a>
    <a href="/${destination}"><i style="${marker}"></i><span>${prefix} ${suffix}</span></a>
  </nav>`;
}

function reportButtons(count) {
  const buttons = Array.from({ length: count }, (_, i) =>
    `<button><span>Quarterly report for project ${i}</span></button>`);
  return `<style>button { display:block; font:16px monospace; margin-bottom:12px; height:36px;
    width:140px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap }</style>${buttons.join("")}`;
}

function nameFields({ crossed = true, stacked = false, extra = "" } = {}) {
  const columns = stacked ? "180px" : "100px 180px";
  const rows = stacked ? "auto 36px auto 36px" : "36px 36px";
  return `<form style="display:grid;grid-template-columns:${columns};grid-template-rows:${rows};gap:8px;align-items:center">
    <label for="${crossed ? "last" : "first"}"><span>First name</span></label>
    <input id="first" value="private-example" style="height:28px">
    <label for="${crossed ? "first" : "last"}">Last name</label>
    <input id="last" style="height:28px">
    ${extra}</form>`;
}

const crossedCases = [
  ...[false, true].flatMap(stacked => [true, false].map(crossed => ({
    name: `${crossed ? "crossed" : "correct"} field labels ${stacked ? "above" : "beside"} inputs`,
    html: nameFields({ crossed, stacked }),
    expected: crossed ? ["crossed-labels"] : [],
    verify(report) {
      const issues = report.analyses.interactionClarity.issues;
      assert.doesNotMatch(JSON.stringify(issues), /private-example/);
      if (!crossed) return;
      assert.equal(issues[0].position, stacked ? "above" : "left");
      assert.deepEqual(issues[0].pairs.map(pair => pair.target), ["#first", "#last"]);
    },
  }))),
  {
    name: "multiple labels for a field make a swap ambiguous",
    html: nameFields({ extra: '<label for="first">Other name</label>' }),
  },
  {
    name: "labels split between forms are not paired by distance",
    html: `<form id="second"></form>${nameFields().replace('id="last"', 'id="last" form="second"')}`,
  },
  {
    name: "a hidden label is insufficient evidence of a swap",
    html: nameFields().replace("<label ", '<label style="visibility:hidden" '),
  },
];

function partialButton(cover, style = "") {
  return `<div style="position:relative;width:200px;height:50px;${style}">
    <button class="save" style="display:block;width:100%;height:100%">Save</button>
    ${cover}</div>`;
}

const shield = style => `<div class="shield" style="position:absolute;top:0;right:0;width:40%;height:100%;${style}"></div>`;

const hitCases = [
  {
    name: "another button intercepts the right side while the center still works",
    html: partialButton(`<button class="remove" style="position:absolute;left:120px;top:0;width:140px;height:50px">
      <span style="display:block">Remove</span></button>`),
    expected: ["partial-hit-target"],
    verify(report) {
      const { selector, blockerSelector, samples, intercepted, example, center } = report.analyses.interactionClarity.issues[0];
      assert.deepEqual([selector, blockerSelector, samples, intercepted], ["button.save", "button.remove", 25, 10]);
      assert.deepEqual(center, { x: 140, y: 65 });
      assert.deepEqual(example, { x: 180, y: 45 });
    },
  },
  {
    name: "an invisible overlay intercepts a button without an explicit z-index",
    html: partialButton(shield("")),
    expected: ["partial-hit-target"],
    verify: report => assert.equal(report.analyses.interactionClarity.issues[0].blockerSelector, "div.shield"),
  },
  {
    name: "a click-through overlay preserves the entire target",
    html: partialButton(shield("pointer-events:none")),
  },
  {
    name: "a button receives clicks on its own decoration",
    html: `<button style="position:relative;width:200px;height:50px">Save${shield("")}</button>`,
  },
  {
    name: "a narrow edge overlap alone is inconclusive",
    html: partialButton(shield("width:15%")),
  },
  {
    name: "a covered center is outside the partial hit check",
    html: partialButton(shield("width:60%")),
  },
  {
    name: "a clipped button does not participate in hits outside the clip",
    html: partialButton(shield("")).replace('class="save" style="', 'class="save" style="clip-path:inset(0 40% 0 0);'),
  },
  {
    name: "a floating dock may temporarily cover the edge",
    html: partialButton(`<div style="position:fixed;left:160px;top:40px"><button style="width:120px;height:50px">Help</button></div>`),
  },
  {
    name: "a local scroller may temporarily obscure part of a button",
    html: partialButton(shield("") + '<div style="height:100px"></div>', "overflow:auto"),
  },
];

export const interactionCases = [
  ...crossedCases,
  ...hitCases,
  {
    name: "different destinations and labels render as identical choices",
    html: reports(), screenshots: true, expected: ["indistinguishable-choices"],
    verify(report) {
      const [issue] = report.analyses.interactionClarity.issues;
      assert.equal(issue.category, "indistinguishable-choices");
      assert.notEqual(issue.uxlyId, issue.peerUxlyId);
      assert.ok(issue.rect.top < issue.peerRect.top);
      assert.equal(report.scoring.dimensions.interaction.deductions[0].count, 1);
      assert.equal(report.summary.findingCounts.warn, 1);
    },
  },
  { name: "truncation alone does not establish a visual match", html: reports() },
  {
    name: "buttons with nested text are grouped while every ambiguous pair scores",
    html: reportButtons(6), screenshots: true,
    expected: Array(4).fill("indistinguishable-choices"),
    verify(report) {
      assert.equal(report.analyses.interactionClarity.issues.length, 5);
      assert.equal(report.scoring.dimensions.interaction.deductions[0].count, 5);
      assert.match(report.findings[3].message, /2 more examples/);
    },
  },
  {
    name: "offscreen labels provide no pixel evidence",
    html: '<div style="height:840px"></div>' + reportButtons(2), screenshots: true,
  },
  {
    name: "a label that changed between screenshots is skipped",
    html: reportButtons(2) + `<script>
      const label = document.querySelector("button span");
      new MutationObserver((changes, observer) => {
        observer.disconnect();
        label.textContent += " updated";
      }).observe(label, { attributes:true, attributeFilter:["style"] });</script>`,
    screenshots: true,
    verify: report => assert.deepEqual(report.analyses.unverifiedContrast, ["span"]),
  },
  ...[
    ["distinct visible prefixes", { prefix: "Financial report" }],
    ["different visible icons", { marker: "border-radius:50%" }],
    ["two links to the same destination", { destination: "first" }],
    ["the same full label repeated", { suffix: "January" }],
  ].map(([name, options]) => ({ name, screenshots: true, html: reports(options) })),
  ...["div", "button"].map(tag => ({
    name: `button appearance on a ${tag} with pointer feedback`,
    html: `<${tag} style="display:inline-block;background:#124578;color:white;border:0;border-radius:4px;padding:12px 20px;cursor:pointer">Download</${tag}>`,
    expected: tag === "div" ? ["button-without-semantics"] : [],
  })),
  ...[false, true].map(disabled => ({
    name: `unavailable cursor and dimmed treatment on ${disabled ? "disabled" : "enabled"} button`,
    html: `<button ${disabled ? "disabled" : ""} style="opacity:.6;cursor:not-allowed;color:black;background:white;padding:8px">Edit</button>`,
    expected: disabled ? [] : ["conflicting-disabled-state"],
  })),
  {
    name: "unrelated underline elsewhere in prose is not a neighboring decoy",
    html: `<p><u>Note</u> that all details are <a href="/news" style="color:inherit;text-decoration:none">here</a>.</p>`,
    expected: ["indistinct-inline-link"],
  },
  {
    name: "an image alternative can label an adjacent icon button",
    html: `<img hidden id="search" alt="Search"><button aria-labelledby="search">${icon}</button>`,
  },
  {
    name: "underline on adjacent text instead of the link",
    html: `<p>Please <u>click</u> <a class="start" href="/game" style="color:inherit;text-decoration:none">HERE</a> to begin.</p>`,
    expected: ["misleading-link-cue"],
    verify: report => assert.equal(report.analyses.interactionClarity.issues[0].selector, "a.start"),
  },
  {
    name: "inline link visually identical to its surrounding prose",
    html: inlineLink("black", "none"),
    expected: ["indistinct-inline-link"],
  },
  {
    name: "color-only inline link with distinct text contrast invites review",
    html: inlineLink("#226c8e", "none"),
    verify: report => assert.equal(report.analyses.interactionClarity.issues[0].severity, "info"),
  },
  {
    name: "underlined inline link with the same color as its paragraph",
    html: inlineLink("black", "underline"),
    verify: report => assert.deepEqual(report.analyses.interactionClarity.issues, []),
  },
  {
    name: "faint Next beside a prominent Cancel in a shared row",
    html: actions("#b5bbc0"),
    expected: ["low-contrast", "inverted-action-hierarchy"],
  },
  {
    name: "faint Next and prominent Cancel belong to separate forms",
    html: actions("#b5bbc0", true),
    expected: ["low-contrast"],
  },
  {
    name: "Next remains readable beside a filled Cancel",
    html: actions("#222"),
  },
  {
    name: "image-only story link has no name",
    html: imageLink(""),
    expected: ["unnamed-image-control"],
  },
  {
    name: "image alternative names a story link",
    html: imageLink("Read the weather report"),
  },
  {
    name: "decorative SVG leaves its button unnamed",
    html: `<button>${icon}</button>`,
    expected: ["unnamed-image-control"],
  },
  {
    name: "icon buttons have accessible names or inactive states",
    html: `<span hidden id="name">Edit</span><div style="display:flex;gap:16px">
      <button aria-labelledby="name">${icon}</button><button aria-label="Save">${icon}</button>
      <button disabled>${icon}</button><button inert>${icon}</button>
    </div>`,
  },
];
