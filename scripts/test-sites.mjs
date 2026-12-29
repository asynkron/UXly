import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { analyzePage, settleDocument, waitForDocument } from "../lib/analyze-page.mjs";
import { CdpClient, evaluate, findChromium, launchChromium, waitForProcessExit } from "../lib/cdp.mjs";

// Title checks catch consent walls, error pages and unexpected redirects.
// Public designs change. Keep exact finding expectations in the offline cases.
const sites = new Map([
  ["linear", ["linear.app/", /Linear/i]],
  ["apple", ["www.apple.com/", /Apple/i]],
  ["vercel", ["vercel.com/", /Vercel/i]],
  ["stripe", ["stripe.com/", /Stripe/i]],
  ["tailwind", ["tailwindcss.com/", /Tailwind CSS/i]],
  ["notion", ["www.notion.com/", /Notion/i]],
  ["ikea", ["www.ikea.com/", /IKEA/i]],
  ["raycast", ["www.raycast.com/", /Raycast/i]],
  ["framer", ["www.framer.com/", /Framer/i]],
  ["govuk-passport", ["www.gov.uk/renew-adult-passport", /adult passport/i]],
  ["govuk-buttons", ["design-system.service.gov.uk/components/button/", /Button.*GOV.UK/i]],
  ["react-learn", ["react.dev/learn", /Quick Start.*React/i]],
  ["github-docs", ["docs.github.com/en/get-started/using-github/hello-world", /Hello World.*GitHub/i]],
  ["nasa-mars", ["science.nasa.gov/mars/facts/", /Mars.*NASA/i]],
  ["nngroup-heuristics", ["www.nngroup.com/articles/ten-usability-heuristics/", /Usability Heuristics/i]],
  ["github-pricing", ["github.com/pricing", /pricing.*GitHub/i]],
  ["dropbox-plans", ["www.dropbox.com/plans", /Dropbox.*plan|plan.*Dropbox/i]],
  ["figma-pricing", ["www.figma.com/pricing/", /Figma.*pric|pric.*Figma|prissättning.*Figma/i]],
  ["shopify-pricing", ["www.shopify.com/pricing", /Shopify.*pric|pric.*Shopify/i]],
  ["apple-compare", ["www.apple.com/mac/compare/", /Compare Mac/i]],
  ["ableton-live", ["www.ableton.com/en/live/", /Live.*Ableton/i]],
  ["nike-shoes", ["www.nike.com/w/mens-shoes-nik1zy7ok", /Shoes.*Nike/i]],
  ["airbnb", ["www.airbnb.com/", /Airbnb/i]],
  ["stripe-checkout", ["stripe.com/payments/checkout", /Stripe Checkout/i]],
]);

// Pair the W3C examples with their repairs. The last two sites provide
// controls for deliberate visual experimentation and sparse layouts.
const challenges = new Map([
  ...["home", "news", "tickets", "survey"].flatMap(page => [
    [`${page}-before`, [`www.w3.org/WAI/demos/bad/before/${page}.html`, new RegExp(`inaccessible ${page} page`, "i")]],
    [`${page}-after`, [`www.w3.org/WAI/demos/bad/after/${page}.html`, new RegExp(`\\baccessible ${page} page`, "i")]],
  ]),
  ["inyerface", ["userinyerface.com/", /User Inyerface/i]],
  ["inyerface-form", ["userinyerface.com/game.html", /User Inyerface/i]],
  ["arngren", ["www.arngren.net/", /ATV.*drone|Arngren/i]],
  ["yale", ["www.art.yale.edu/", /Yale School of Art/i]],
  ["berkshire", ["www.berkshirehathaway.com/", /Berkshire Hathaway/i]],
]);

// Separate follow-up pages test hypotheses found in the initial comparison.
const followups = new Map([
  ["wiki", ["www.wikipedia.org/", /Wikipedia/i]],
  ["duck", ["duckduckgo.com/", /DuckDuckGo/i]],
  ["login", ["github.com/login", /GitHub/i]],
  ["example", ["example.com/", /Example Domain/i]],
  ["gov", ["www.gov.uk/", /GOV.UK/i]],
  ["w3c", ["www.w3.org/", /W3C/i]],
]);

const { values, positionals } = parseArgs({
  options: { list: { type: "boolean" }, narrow: { type: "boolean" }, challenge: { type: "boolean" }, followup: { type: "boolean" } },
  allowPositionals: true,
});
if (values.challenge && values.followup) throw new Error("Choose one suite per run.");
const suite = values.challenge ? challenges : values.followup ? followups : sites;
const ids = positionals.length ? [...new Set(positionals)] : [...suite.keys()];
for (const id of ids) {
  if (!suite.has(id)) throw new Error(`Unknown site "${id}". Use ${values.challenge ? "--challenge " : values.followup ? "--followup " : ""}--list to see available IDs.`);
}
const viewport = values.narrow
  ? { width: 390, height: 844, mobile: true }
  : { width: 1440, height: 900, mobile: false };

async function scan(cdp, id, directory) {
  const [address, titlePattern] = suite.get(id);
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
  try {
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    const send = (method, params) => cdp.send(method, params, sessionId);
    await send("Page.enable");
    await send("Emulation.setDeviceMetricsOverride", { ...viewport, deviceScaleFactor: 1 });
    const navigation = await send("Page.navigate", { url: `https://${address}` });
    if (navigation.errorText) throw new Error(navigation.errorText);
    await waitForDocument(cdp, sessionId, 50_000);
    await settleDocument(cdp, sessionId, 1800);
    const page = await evaluate(cdp, sessionId, `(() => {
      document.getAnimations().forEach(animation => animation.pause());
      document.querySelectorAll("video").forEach(video => video.pause());
      return { title: document.title, length: document.body.innerText.trim().length,
        status: performance.getEntriesByType("navigation")[0]?.responseStatus };
    })()`);
    if (page.status >= 400 || !titlePattern.test(page.title) || page.length < (values.followup ? 15 : 100)) {
      throw new Error(`Unexpected page ${JSON.stringify(page)}`);
    }
    const capture = await send("Page.captureScreenshot", { format: "png" });
    const report = await analyzePage(cdp, sessionId);
    if (!report.totalElementsAnalyzed || !titlePattern.test(report.title)) throw new Error("Page changed during analysis");
    await writeFile(join(directory, id + ".png"), Buffer.from(capture.data, "base64"));
    await writeFile(join(directory, id + ".json"), JSON.stringify({ ...report, viewport }, null, 2));
    const { error, warn } = report.summary.findingCounts;
    const { labels, contrast, unverifiedContrast } = report.analyses;
    const details = values.challenge
      ? `  ${report.score}/100  ${labels.length} unlabeled controls  ${contrast.length} low-contrast elements`
      : "";
    console.log(`${id}  ${error} errors  ${warn} warnings  ${unverifiedContrast.length} unverified contrast${details}`);
  } finally {
    await cdp.send("Target.closeTarget", { targetId }).catch(() => {});
  }
}

async function run() {
  await mkdir(".uxly/sites", { recursive: true });
  const directory = await mkdtemp(`.uxly/sites/${viewport.width}-`);
  console.log(`Saving reports and captures in ${directory}`);
  const profileDirectory = await mkdtemp(join(tmpdir(), "uxly-sites-"));
  let browser, cdp;
  try {
    browser = await launchChromium({ executable: await findChromium(), profileDirectory, timeoutMs: 60_000 });
    cdp = new CdpClient(browser.webSocketUrl);
    await cdp.ready();
    for (const id of ids) {
      try {
        await scan(cdp, id, directory);
      } catch (error) {
        console.error(`${id} failed — ${error.message}`);
        process.exitCode = 1;
      }
    }
  } finally {
    await cdp?.send("Browser.close").catch(() => {});
    cdp?.close();
    await waitForProcessExit(browser?.process);
    await rm(profileDirectory, { recursive: true, force: true, maxRetries: 5 });
  }
}

if (values.list) {
  for (const id of ids) console.log(`${id}\thttps://${suite.get(id)[0]}`);
} else {
  await run();
}
