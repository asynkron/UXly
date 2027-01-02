import assert from "node:assert/strict";

function measured(report, ...sides) {
  const { crampedPadding } = report.analyses;
  assert.equal(crampedPadding.length, 1);
  const [issue] = crampedPadding;
  assert.equal(issue.source, "masked-pixel");
  assert.deepEqual(Object.keys(issue.gaps).sort(), sides.sort());
  for (const gap of Object.values(issue.gaps)) assert.ok(gap >= 0 && gap < 8);
  const finding = report.findings.find(f => f.category === "cramped-padding");
  assert.deepEqual(finding.rect, issue.rect);
  assert.equal(finding.uxlyId, issue.uxlyId);
  const deductions = Object.values(report.scoring.dimensions).flatMap(d => d.deductions);
  assert.equal(deductions.find(d => d.category === "cramped-padding").count, 1);
  return issue;
}

// Each triplet must have identical pixels, visual structure and verdict.
function card(layout, inset) {
  const label = "<span>Revenue</span>";
  const text = layout === "outer" ? label : `<div><div style="padding:${inset}px">${label}</div></div>`;
  const layer = layout === "layer";
  return {
    name: `padding of ${inset}px with ${layout} spacing`,
    sameView: "revenue-card-" + inset,
    html: `<style>body{background:#eee;font:16px/20px Arial}
      section,.copy{box-sizing:border-box;width:300px;height:110px;position:absolute;top:40px;left:40px}
      section{border:1px solid #456;background:white;padding:${layout === "outer" ? inset : 0}px}
      .copy{padding:1px}</style>
      <section>${layer ? "" : text}</section>${layer ? '<div class="copy">' + text + '</div>' : ''}`,
    expected: inset ? [] : ["cramped-padding"],
    verify(report) {
      if (inset) return assert.deepEqual(report.analyses.crampedPadding, []);
      const issue = measured(report, "top", "left");
      assert.equal(issue.selector, "section");
      assert.ok(issue.gaps.top > 0 && issue.gaps.left <= 2);
    },
  };
}

const border = "border:1px solid;width:300px;height:48px;font:16px/20px Arial";
export const visualPaddingCases = [
  ...[0, 16].flatMap(inset => ["outer", "inner", "layer"].map(layout => card(layout, inset))),
  ...["Balance", "<span>Balance</span>"].map(text => ({
    name: "currentColor border stays visible around " + text,
    sameView: "implicit-border-color",
    html: `<section style="${border}">${text}</section>`,
    expected: ["cramped-padding"],
    verify: report => measured(report, "top", "left"),
  })),
  {
    name: "measure from the inner edge of a thick border",
    screenshots: true,
    html: `<section style="${border};border-width:12px">Summary</section>`,
    expected: ["cramped-padding"],
    verify: report => measured(report, "top", "left"),
  },
  {
    name: "right aligned text on a gradient at double pixel density",
    screenshots: true,
    viewport: { width: 600, height: 360, deviceScaleFactor: 2, mobile: false },
    html: `<div style="width:300px;height:100px;background:linear-gradient(90deg,#123,#245);
      color:white;text-align:right;font:16px/18px Arial"><div><div>FIELD NOTES</div></div></div>`,
    expected: ["cramped-padding"],
    verify: report => measured(report, "top", "right"),
  },
  {
    name: "short line height can put the text range outside a dark card",
    screenshots: true,
    html: `<style>body{background:#0b0b0b;color:white}</style>
      <section style="background:#181818;border:1px solid #333;border-radius:12px;width:340px;height:160px">
        <div><div style="font:bold 20px/16px Arial">Login to your account</div></div></section>`,
    expected: ["cramped-padding"],
    verify: report => measured(report, "top", "left"),
  },
  {
    name: "an inset pseudo-element supplies the visible frame",
    screenshots: true,
    html: `<style>section{position:relative;width:300px;height:100px;font:16px/20px Arial}
      section::before{content:"";position:absolute;inset:0;box-shadow:inset 0 0 0 1px #345}
      footer{position:absolute;bottom:2px;right:2px}</style>
      <section><footer>Balance</footer></section>`,
    expected: ["cramped-padding"],
    verify: report => measured(report, "bottom", "right"),
  },
  {
    name: "invisible and covered text cannot confirm a layout warning",
    screenshots: true,
    html: `<style>section{position:relative;${border};margin-bottom:20px}
      .cover{position:absolute;inset:0;background:white}</style>
      <section><span style="color:transparent">Transparent</span></section>
      <section>Covered<div class="cover"></div></section>`,
    expected: ["low-contrast"],
    verify(report) {
      assert.deepEqual(report.analyses.crampedPadding, []);
      assert.equal(report.summary.findingCounts.warn, 0);
      assert.ok(Object.values(report.scoring.dimensions).every(d =>
        d.deductions.every(entry => entry.category !== "cramped-padding")));
    },
  },
  {
    name: "only the second of two identical selectors has a tight label on a separate layer",
    screenshots: true,
    html: `<style>article{position:absolute;width:280px;height:110px;top:40px;border:1px solid #456}
      .word{position:absolute;font:16px/20px Arial}</style>
      <article style="left:40px"></article><article style="left:360px"></article>
      <div class="word" style="left:57px;top:57px">Shipping</div>
      <div class="word" style="left:361px;top:41px">Billing</div>`,
    expected: ["cramped-padding"],
    verify(report) {
      const issue = measured(report, "top", "left");
      assert.equal(issue.rect.left, 360);
      const { componentId } = report.findings.find(f => f.category === "cramped-padding");
      assert.equal(report.pageModel.nodes.find(n => n.id === componentId)?.rect.left, 360);
    },
  },
  {
    name: "the letter shapes clear a tight line box",
    screenshots: true,
    html: `<section style="${border};padding:6px 0 0 4px">Revenue</section>`,
    verify: report => assert.deepEqual(report.analyses.crampedPadding, []),
  },
  ...["plain", "nested"].map(layout => ({
    name: `${layout} monospace value wraps inside a table cell`,
    sameView: "table-value",
    html: `<style>td{padding:10px 16px}.field{display:flex;flex-direction:column;gap:8px;width:210px}
      .value{font:12px/16px monospace;background:#eee;padding:0 6px;border:1px solid #ccc}</style>
      <table><tr><td>Palette</td><td><div class="field">
        <span class="value">${layout === "plain" ? "gray" : "<span>gray</span>"} | red | yellow | green | blue | cyan | purple | pink</span>
        Available colors</div></td></tr></table>`,
    verify: report => assert.deepEqual(report.analyses.crampedPadding, []),
  })),
  {
    name: "a standalone code block still needs room around its text",
    screenshots: true,
    html: `<code style="display:block;width:220px;font:14px/20px monospace;background:#eee">git status</code>`,
    expected: ["cramped-padding"],
    verify: report => measured(report, "top", "bottom", "left"),
  },
  {
    name: "a compact centered status and a single tight edge are allowed",
    screenshots: true,
    html: `<div style="width:72px;height:20px;text-align:center;background:#dcf4ea;font:12px/20px Arial">Shipped</div>
      <section style="${border};padding-top:20px;margin-top:24px">Delivery details</section>`,
  },
  ...[false, true].map(screenshots => ({
    name: screenshots ? "text below the fold keeps layout evidence" : "layout evidence without captures",
    screenshots,
    html: `<section style="${border};position:absolute;top:${screenshots ? 799 : 40}px">Balance</section>`,
    expected: screenshots ? [] : ["cramped-padding"],
    verify(report) {
      const { crampedPadding, unverifiedPadding } = report.analyses;
      assert.equal((screenshots ? unverifiedPadding : crampedPadding)[0].source, "layout");
      if (screenshots) {
        assert.deepEqual(crampedPadding, []);
        assert.equal(report.score, 100);
      }
    },
  })),
];
