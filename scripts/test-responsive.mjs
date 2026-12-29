import assert from "node:assert/strict";
import { captureLayout, compareLayouts } from "../lib/responsive.mjs";

const checkout = { key: "checkout", label: "checkout", fields: 2, submit: true, alternate: false };
const hidden = { ...checkout, submit: false };
function view(width, overrides = {}) {
  return {
    viewport: { width, height: 800, mobile: width < 600 },
    layout: { headings: 1, links: 4, menu: false, navPercent: 12, forms: [checkout], ...overrides },
  };
}
const wide = view(1440);

const missing = compareLayouts([view(390, { forms: [hidden] }), wide, view(768)]);
assert.deepEqual(missing.map(issues => issues.map(i => i.category)), [["responsive-missing-submit"], [], []]);
assert.equal(missing[0][0].severity, "warn");
assert.match(missing[0][0].message, /checkout.*1440px.*390px/);
console.log("PASS missing submit is attributed to the affected width regardless of input order");

for (const forms of [[], [checkout], [{ ...hidden, alternate: true }], [{ ...hidden, key: "other" }], [hidden, hidden]]) {
  const narrow = view(390, { forms, menu: true, links: 0 });
  assert.deepEqual(compareLayouts([wide, narrow]), [[], []]);
}
assert.deepEqual(compareLayouts([view(1440, { forms: [checkout, checkout] }), view(390, { forms: [hidden] })]), [[], []]);
console.log("PASS replacement menus and actions, absent forms and ambiguous matches stay quiet");

const uncertain = compareLayouts([
  view(1440, { forms: [{ ...checkout, fields: 1 }] }),
  view(390, { headings: 0, links: 0, forms: [{ ...hidden, fields: 1 }] }),
])[1];
assert.deepEqual(uncertain.map(i => i.category), [
  "responsive-missing-submit", "responsive-missing-navigation", "responsive-missing-heading",
]);
assert.ok(uncertain.every(issue => issue.severity === "info"));
console.log("PASS uncertain differences are informational");

const navigation = compareLayouts([view(390, { navPercent: 50 }), view(768, { navPercent: 49 })]);
assert.deepEqual(navigation.map(issues => issues.map(i => i.category)), [["oversized-navigation"], []]);
assert.equal(navigation[0][0].severity, "warn");
console.log("PASS top navigation takes at least half the viewport");

const cdp = {
  async send(method, params, sessionId) {
    assert.equal(method, "Runtime.evaluate");
    assert.equal(sessionId, "session");
    assert.equal(params.returnByValue, true);
    assert.doesNotMatch(params.expression, /\.value\b/);
    return { result: { value: wide.layout } };
  },
};
assert.deepEqual(await captureLayout(cdp, "session"), wide.layout);
console.log("PASS layout capture uses the target session and omits form values");
