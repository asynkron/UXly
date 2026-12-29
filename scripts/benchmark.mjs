import { readFile } from "node:fs/promises";
import { join } from "node:path";

// Each check is one observable feature in the desktop challenge captures.
// Score changes and unrelated warnings do not count as detections.
const pairs = ["home", "news", "tickets", "survey"];
const pages = new Map([
  ...pairs.flatMap(page => ["before", "after"].map(side =>
    [`${page}-${side}`, `w3.org/WAI/demos/bad/${side}/${page}.html`])),
  ["inyerface", "userinyerface.com/"],
  ["inyerface-form", "userinyerface.com/game.html"],
  ["arngren", "arngren.net/"],
  ["yale", "art.yale.edu/"],
  ["berkshire", "berkshirehathaway.com/"],
]);

async function load(directory, id, address) {
  const file = join(directory, id + ".json");
  const report = JSON.parse(await readFile(file, "utf8"));
  const { analyses: a, viewport: v } = report;
  const url = new URL(report.url);
  if (url.hostname.replace(/^www\./, "") + url.pathname !== address ||
      v?.width !== 1440 || v.height !== 900 || v.mobile !== false) {
    throw new Error(`${file} must be a 1440 × 900 desktop capture of ${address}`);
  }
  const lists = [report.findings, a?.labels, a?.contrast, a?.tightLineHeight, a?.unverifiedContrast,
    a?.interactionClarity?.issues, a?.visualHierarchy?.issues, a?.responsive?.issues];
  if (!(report.totalElementsAnalyzed > 0) || !Number.isFinite(report.score) ||
      !lists.every(Array.isArray) || !Number.isFinite(a.responsive.metrics?.pageWidth) ||
      !Number.isFinite(a.visualHierarchy.metrics?.competingImages)) {
    throw new Error(`${file} is incomplete. Re-run the desktop challenge suite.`);
  }
  return a;
}

const interaction = (a, category, selector) => a.interactionClarity.issues.some(f =>
  f.category === category && f.severity !== "info" && (!selector || f.selector === selector));
const contrast = (a, selector) => a.contrast.some(c => c.selector === selector && c.ratio < c.required);
const headings = (a, selector) => a.contrast.some(c => c.selector === selector &&
  c.fgColor === "rgb(65, 84, 93)" && c.bgColor === "rgb(169, 184, 191)" && c.ratio < c.required);
const clutter = a => a.visualHierarchy.issues.some(f => f.category === "visual-clutter");
const overflow = a => a.responsive.issues.some(f => f.category === "horizontal-overflow");

// Controls use the repaired page's semantic category, since a repair can
// change the tag or selector. Any hit on a control calls for manual review.
const checks = [
  ["home", "sidebar contrast", a => headings(a, "b"), a => a.contrast.length > 0],
  // Four unnamed navigation images are shared by all the original pages.
  ["home", "three additional unnamed image links", a => a.interactionClarity.issues.filter(f =>
    f.category === "unnamed-image-control" && f.selector === "a" && f.severity !== "info").length >= 7,
    a => interaction(a, "unnamed-image-control")],
  ["news", "tight article copy", a => a.tightLineHeight.includes("div"), a => a.tightLineHeight.length > 0],
  ["tickets", "ticket table contrast", a => headings(a, "font"), a => a.contrast.length > 0],
  ["tickets", "tight paragraphs", a => a.tightLineHeight.includes("p"), a => a.tightLineHeight.length > 0],
  ["survey", "unlabeled radio buttons", a => a.labels.some(l => l.type === "radio")],
  ["survey", "unlabeled city selector alongside Quick Menu",
    a => a.labels.filter(l => l.type === "select-one").length >= 2, a => a.labels.some(l => l.type === "select-one")],
  ["survey", "unlabeled contact fields", a => a.labels.some(l => l.type === "text")],
  ["inyerface", "decoy underline", a => interaction(a, "misleading-link-cue", "a.start__link")],
  ["inyerface", "NO button contrast", a => contrast(a, "button.start__button")],
  ["inyerface-form", "Next versus Cancel", a => interaction(a, "inverted-action-hierarchy", "a.button--secondary")],
  ["inyerface-form", "unlabeled text fields", a => a.labels.some(l => l.selector === "input.input.input--blue")],
  ["arngren", "competing images", a => clutter(a) && a.visualHierarchy.metrics.competingImages > 1],
  ["arngren", "offscreen controls", a => overflow(a) && a.responsive.metrics.offscreenControls > 0],
];

async function benchmark(directory) {
  const results = new Map();
  for (const [id, address] of pages) results.set(id, await load(directory, id, address));
  let hits = 0, controls = 0, flags = 0;
  function control(label, flagged) {
    controls++;
    if (flagged) flags++;
    console.log(`  ${flagged ? "REVIEW" : "CLEAR"}  ${label}`);
  }
  for (const [id, label, check, repaired = check] of checks) {
    const paired = pairs.includes(id);
    const hit = check(results.get(paired ? id + "-before" : id));
    if (hit) hits++;
    console.log(`${hit ? "HIT " : "MISS"}  ${id} — ${label}`);
    if (paired) control(id + "-after", repaired(results.get(id + "-after")));
  }
  for (const id of ["yale", "berkshire"]) {
    control(id + " — competing images", clutter(results.get(id)));
    control(id + " — horizontal overflow", overflow(results.get(id)));
  }
  const unresolved = pairs.reduce((n, id) => n + results.get(id + "-after").unverifiedContrast.length, 0);
  const rate = (n, total) => `${n}/${total} (${Math.round(n * 100 / total)}%)`;
  console.log(`\nExpected signals detected  ${rate(hits, checks.length)}`);
  console.log(`Control flags to review    ${rate(flags, controls)}`);
  console.log(`Unverified contrast elements on repaired pages  ${unresolved}`);
  console.log("These observations cover the selected checks only. Inspect the captures for page changes and possible false positives.");
}

try {
  if (process.argv.length !== 3) throw new Error("Usage: node scripts/benchmark.mjs <desktop-challenge-directory>");
  await benchmark(process.argv[2]);
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
