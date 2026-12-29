import assert from "node:assert/strict";

// Each pair changes a single CSS property while keeping the page structure intact.
function pricing(lastColor) {
  return `<style>
    .plans { display:grid; grid-template-columns:repeat(3,220px); gap:24px; align-items:start }
    .plans button { padding:10px 18px; border:none; background:#123456; color:white }
    .plans article:last-child button { background:${lastColor} }
  </style>
  <section class="plans">
    <article><h2>Free</h2><p>For personal projects</p><button>Choose Free</button></article>
    <article><h2>Pro</h2><p>For teams sharing work across projects</p><button>Choose Pro</button></article>
    <article><h2>Studio</h2><p>For larger teams</p><button>Choose Studio</button></article>
  </section>`;
}

function products(textOverflow) {
  return `<style>
    .products { display:grid; grid-template-columns:repeat(3,160px); gap:24px }
    .name { display:block; white-space:nowrap; overflow:hidden; text-overflow:${textOverflow} }
  </style>
  <section class="products">
    <article><span class="name">Desk lamp</span><strong>$90</strong></article>
    <article><span class="name">Adjustable oak reading lamp</span><strong>$180</strong></article>
    <article><span class="name">Floor lamp</span><strong>$240</strong></article>
  </section>`;
}

function checkout(layer) {
  // The decoration's child has a higher z-index than Pay in both cases.
  return `<div style="width:260px;position:relative;isolation:isolate">
    <button class="pay" style="position:relative;z-index:2;width:100%;padding:12px">Pay $90</button>
    <div class="sheen" style="position:absolute;inset:0;z-index:${layer}">
      <div style="position:absolute;inset:0;z-index:8"></div>
    </div>
  </div>`;
}

function featureCell(included) {
  return `<td><span><span class="${included ? "check" : "dash"}" role="img"
    aria-label="${included ? "Included" : "Unavailable"}">
    <svg width="12" height="12" aria-hidden="true">
      <path d="${included ? "M1 6L5 10L11 2" : "M1 6H11"}" fill="none" stroke="currentColor"/>
    </svg>
  </span></span></td>`;
}

// The row label supplies the first gutter. The four plan columns are peers.
function planComparison(flushColumn) {
  return `<style>
    table { width:750px; table-layout:fixed; border-collapse:collapse; text-align:start }
    th { text-align:start; padding:16px 12px 16px 0 }
    th + th, td { padding:0 0 0 12px }
    th:nth-child(2), .monthly td:first-of-type,
    .yearly td:nth-of-type(${flushColumn}) { padding-left:0 }
  </style>
  <table>
    <thead><tr><th>Plan</th><th><span>Basic</span></th><th><span>Pro</span></th>
      <th><span>Team</span></th><th><span>Studio</span></th></tr></thead>
    <tbody>
      <tr class="monthly"><th scope="row">Pay monthly</th><td>$10</td><td>$20</td><td>$35</td><td>$60</td></tr>
      <tr class="yearly"><th scope="row">Pay yearly</th><td>$100</td><td>$200</td><td>$350</td><td>$600</td></tr>
    </tbody>
  </table>`;
}

function comparisonFigures(lastFamily) {
  return `<style>
    section { display:flex }
    figure { margin:12px; text-align:center }
    span { display:block }
    .value { font:42px Georgia }
    .caption { font:14px Arial }
    figure:last-child .caption { font-family:${lastFamily} }
  </style><section>${[16, 20, 24].map(hours => `
    <figure><span class="qualifier">Up to</span><span class="value">${hours}</span>
      <span class="caption">hours of playback</span></figure>`).join("")}</section>`;
}

export const commerceCases = [
  {
    name: "Apple-style comparison figures distinguish values and captions",
    html: comparisonFigures("Arial"),
  },
  {
    name: "one caption changes font across comparison figures",
    html: comparisonFigures("Georgia"),
    expected: ["mixed-fonts"],
  },
  {
    name: "Stripe-style chart bars share a bottom edge",
    html: `<div style="display:flex;align-items:end;gap:8px">
      <div style="background:#333;height:72px;width:24px"></div>
      <div style="background:#333;height:75px;width:24px"></div></div>`,
  },
  {
    name: "checkout amounts of different widths share a right edge",
    html: `<div style="display:flex;flex-direction:column;align-items:end">
      <span style="width:72px;text-align:right">$75</span>
      <span style="width:75px;text-align:right">$125</span></div>`,
  },
  {
    name: "equal-width checkout amounts shifted sideways by two pixels",
    html: `<div style="display:flex;flex-direction:column;align-items:end">
      <span style="width:72px;text-align:right">$75</span>
      <span style="width:72px;text-align:right;margin-right:2px">$125</span></div>`,
    expected: ["misaligned-siblings"],
    verify: report => assert.equal(report.analyses.alignment[0].axis, "left"),
  },
  {
    name: "same-sized checkout actions shift by three pixels",
    html: `<div style="display:flex;align-items:start;gap:16px">
      <button style="padding:12px">Pay now</button>
      <button style="padding:12px;margin-top:3px">Pay later</button></div>`,
    expected: ["misaligned-siblings"],
    verify: report => assert.equal(report.analyses.alignment[0].offset, 3),
  },
  {
    name: "Shopify-style comparison with gutters between plan columns",
    html: planComparison(1),
  },
  {
    name: "missing gutter between two interior plan columns",
    html: planComparison(3),
    expected: ["outlier", "component-inconsistency"],
    verify: report => assert.deepEqual(report.analyses.repeatedComponents.map(c => c.parentSelector), ["tr.yearly"]),
  },
  {
    name: "plan benefits with space above subsequent items",
    html: `<style>li + li { padding-top:26px }</style>
      <ul><li>Product listings</li><li>Inventory</li><li>Local pickup</li><li>Delivery</li></ul>`,
  },
  {
    name: "GitHub-style feature matrix with round checks and square dashes",
    html: `<style>
      table { width:600px; table-layout:fixed }
      td { text-align:center }
      [role=img] { display:inline-grid; place-items:center; width:20px; height:20px; background:#eee }
      .check { border-radius:50% }
    </style>
    <table>
      <thead><tr><th>Feature</th><th>Free</th><th>Pro</th><th>Studio</th></tr></thead>
      <tbody>
        <tr><th scope="row">Team sharing</th>${[false, true, true].map(featureCell).join("")}</tr>
        <tr><th scope="row">Audit log</th>${[false, false, true].map(featureCell).join("")}</tr>
      </tbody>
    </table>`,
  },
  {
    name: "plan cards with different copy lengths",
    html: pricing("#123456"),
    verify: report => assert.equal(report.consistency["filled-button"].elementCount, 3),
  },
  {
    name: "near-identical color on one plan button",
    html: pricing("#123457"),
    expected: ["near-miss-color"],
  },
  {
    name: "product grid with an intentionally shortened title",
    html: products("ellipsis"),
    verify: report => assert.deepEqual(report.analyses.truncation.map(t => t.type), ["ellipsis"]),
  },
  {
    name: "product grid with a silently clipped title",
    html: products("clip"),
    expected: ["text-clipped"],
    verify: report => assert.deepEqual(report.analyses.truncation.map(t => t.selector), ["span.name"]),
  },
  {
    name: "payment button above a nested stacking context",
    html: checkout(1),
  },
  {
    name: "payment button covered by a nested stacking context",
    html: checkout(3),
    expected: ["blocked-interactive"],
    verify: report => assert.deepEqual(report.analyses.zIndex.blockedInteractive.map(b => b.blockedSelector), ["button.pay"]),
  },
];
