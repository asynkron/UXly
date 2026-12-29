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

export const interactionCases = [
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
