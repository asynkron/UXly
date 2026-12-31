import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { analyzePage, settleDocument } from "../lib/analyze-page.mjs";
import { CdpClient, delay, evaluate, findChromium, launchChromium, waitForProcessExit } from "../lib/cdp.mjs";
import { sites, frameworkSites } from "./model-sites.mjs";
import { checkPageModel } from "./check-page-model.mjs";
import { review, scoreViews } from "./score-model-sites.mjs";

const { values, positionals } = parseArgs({
  allowPositionals: true, options: { frameworks: { type: "boolean" }, list: { type: "boolean" }, score: { type: "string" } },
});
const suite = values.frameworks ? frameworkSites : sites;
const selected = [...suite].filter(([id, { group }]) => !positionals.length || positionals.includes(group) || positionals.includes(id));
for (const name of positionals) {
  if (!selected.some(([id, { group }]) => id === name || group === name)) throw Error("Unknown group or site " + name);
}
const viewports = [{ width: 1440, height: 900, mobile: false }, { width: 390, height: 844, mobile: true }];

async function timeout(promise, ms, message) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error(message)), ms);
    })]);
  } finally { clearTimeout(timer); }
}

async function scan(cdp, browserContextId, row, directory) {
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank", browserContextId });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  const send = (method, params) => cdp.send(method, params, sessionId);
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { ...row.viewport, deviceScaleFactor: 1 });
  const nav = await send("Page.navigate", { url: row.url });
  if (nav.errorText) throw Error(nav.errorText);
  // Analytics and embeds may never load. Require a rendered document and record its state.
  const start = Date.now();
  while (await evaluate(cdp, sessionId, "document.readyState === 'loading'")) {
    if (Date.now() - start > 12000) throw Error("Document still loading");
    await delay(100);
  }
  await timeout(settleDocument(cdp, sessionId, 1800), 6500, "Fonts or paint timed out");
  const page = await evaluate(cdp, sessionId, `(() => {
    document.getAnimations().forEach(a => a.pause());
    document.querySelectorAll("video").forEach(v => v.pause());
    return { title: document.title, resolved: location.href, ready: document.readyState,
      status: performance.getEntriesByType("navigation")[0]?.responseStatus,
      width: visualViewport?.width ?? innerWidth, height: visualViewport?.height ?? innerHeight,
      chars: document.body.innerText.trim().length };
  })()`);
  Object.assign(row, page);
  const save = data => writeFile(join(directory, row.key + ".png"), Buffer.from(data, "base64"));
  if (page.status >= 400 || !page.title ||
      /access denied|just a moment|captcha|verify you are human|robot check|prove your humanity|real user|bot or not|blocked|attention required|security check/i.test(page.title)) {
    await save((await send("Page.captureScreenshot", { format: "png" })).data);
    row.state = "unexpected";
    return;
  }
  row.state = "analyzing";
  let screenshot;
  const report = await analyzePage(cdp, sessionId, { onScreenshot: data => { screenshot = data; } });
  await save(screenshot);
  if (!report.totalElementsAnalyzed || report.url !== page.resolved || report.title !== page.title) {
    throw Error("Empty model or page changed during analysis");
  }
  await writeFile(join(directory, row.key + ".json"), JSON.stringify({ ...report, viewport: row.viewport }));
  row.errors = checkPageModel(report);
  row.nodes = report.pageModel.nodes.length - 1;
  row.state = row.errors.length ? "invalid" : "captured";
}

async function run() {
  await mkdir(".uxly/sites", { recursive: true });
  const directory = await mkdtemp(".uxly/sites/model-");
  console.log(directory);
  const profileDirectory = await mkdtemp(join(tmpdir(), "uxly-model-"));
  let browser, cdp;
  try {
    browser = await launchChromium({ executable: await findChromium(), profileDirectory, timeoutMs: 60000 });
    cdp = new CdpClient(browser.webSocketUrl);
    await cdp.ready();
    const { product } = await cdp.send("Browser.getVersion");
    const results = [];
    const queue = [...selected];
    async function worker() {
      while (queue.length) {
        const [id, site] = queue.shift();
        for (const viewport of viewports) {
          const row = { ...site, key: id + "-" + viewport.width, viewport, state: "loading" };
          const { browserContextId } = await cdp.send("Target.createBrowserContext", { disposeOnDetach: true });
          try {
            await timeout(scan(cdp, browserContextId, row, directory), 60000, "View timed out");
          } catch (e) {
            row.error = e.message;
            row.state = row.state === "loading" ? "unavailable" : "failed";
          } finally {
            await cdp.send("Target.disposeBrowserContext", { browserContextId }).catch(() => {});
          }
          results.push(row);
          console.log(results.length, row.key, row.state, row.status, row.error || row.errors?.[0] || row.title);
          if (["invalid", "failed"].includes(row.state)) process.exitCode = 1;
        }
      }
    }
    await Promise.all(Array.from({ length: 4 }, worker));
    await writeFile(join(directory, "summary.json"), JSON.stringify({ product, results }, null, 2));
    const fields = values.frameworks ? 6 : 4;
    const sheet = results.filter(r => r.state === "captured").map(r => r.key + "\t" + "\t?".repeat(fields) + "\t\n");
    await writeFile(join(directory, "review.tsv"), sheet.sort().join(""));
    console.log(Object.fromEntries([...Map.groupBy(results, r => r.state)].map(([key, rows]) => [key, rows.length])));
    if (!results.some(r => r.state === "captured")) process.exitCode = 1;
  } finally {
    await cdp?.send("Browser.close").catch(() => {});
    cdp?.close();
    await waitForProcessExit(browser?.process);
    await rm(profileDirectory, { recursive: true, force: true, maxRetries: 5 });
  }
}

if (values.score) {
  const views = await review(values.score);
  if (!views.length) throw Error("No scored views yet. Label the captures in review.tsv first.");
  for (const { key, differences, expected, actual } of views) {
    if (differences.length) console.log(key, differences.map(r => `${r} expected ${expected[r]}, got ${actual[r]}`).join(", "));
  }
  console.table(scoreViews(views));
} else if (values.list) {
  for (const [id, { group, url }] of selected) console.log(group, id, url);
} else {
  await run();
}
