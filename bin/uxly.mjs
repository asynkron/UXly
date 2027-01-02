#!/usr/bin/env node

import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { analyzePage, settleDocument, waitForDocument } from "../lib/analyze-page.mjs";
import { captureLayout, compareLayouts } from "../lib/responsive.mjs";
import { reviewPage } from "../lib/review.mjs";
import { comparePageModels, visualRole } from "../lib/site-patterns.mjs";
import {
  CdpClient,
  evaluate,
  findChromium,
  launchChromium,
  resolveCdpWebSocket,
  waitForProcessExit,
} from "../lib/cdp.mjs";

const rootDirectory = dirname(dirname(fileURLToPath(import.meta.url)));
const packageMetadata = JSON.parse(await readFile(resolve(rootDirectory, "package.json"), "utf8"));

const globalHelp = `UXly ${packageMetadata.version} — browser-rendered UI consistency analysis

Usage:
  uxly analyze <url> [options]
  uxly analyze --cdp <endpoint> [--target <text>] [options]
  uxly compare <report.json> <report.json> [...] [--json]
  uxly --help
  uxly --version

Commands:
  analyze    Analyze a URL or a page in an existing Chromium session
  compare    Learn component patterns across saved page reports

Run "uxly analyze --help" or "uxly compare --help" for options.`;

const compareHelp = `Usage:
  uxly compare <report.json> <report.json> [...] [--json]

Compare saved single-viewport reports offline. Use the same site and viewport.
Patterns require matching components on at least three distinct page URLs.
Include another page to check for structural differences.

  --json      Write patterns and advisory findings as JSON
  -h, --help  Show this help

Exit codes:
  0  Comparison completed
  2  Usage or report error`;

const analyzeHelp = `Usage:
  uxly analyze <url> [options]
  uxly analyze --cdp <endpoint> [--target <text>] [options]

Input:
  <url>                    http(s), file URL, localhost URL, or local HTML path
  --url <url>              Named form of the positional URL
  --cdp <endpoint>         Existing Chromium CDP HTTP or WebSocket endpoint
  --target <text>          Match an existing tab by URL, title, or target id

Browser:
  --viewport <width>x<height>  Viewport used for analysis (default: 1440x900)
  --responsive                 Compare desktop, tablet and mobile layouts
  --timeout <ms>               Navigation timeout (default: 30000)
  --settle <ms>                Extra wait after load and fonts (default: 250)
  --chrome <path>              Chromium/Chrome executable
  --headed                     Show the launched browser
  --no-screenshots             Use DOM contrast and skip the pixel comparison of choices

Output:
  --json                    Write compact, machine-readable JSON to stdout
  --structure               Show up to 120 nodes per viewport (JSON always includes the full tree)
  --output <path>           Also save a pretty-printed JSON report
  --review-command <path>   Send a viewport PNG and evidence to a trusted reviewer
  --fail-on <level>         none, warn, or error (default: none)
  -h, --help                Show this help

Environment:
  CHROME_PATH               Default browser executable

Exit codes:
  0  Analysis completed and fail threshold was not reached
  1  Analysis completed and fail threshold was reached
  2  Usage, navigation, browser, or analysis error`;

class CliError extends Error {}

function optionValue(argumentsList, index, option) {
  const value = argumentsList[index + 1];
  if (!value || value.startsWith("--")) throw new CliError(`${option} requires a value`);
  return value;
}

function parseViewport(value) {
  const match = /^(\d+)x(\d+)$/i.exec(value);
  if (!match) throw new CliError("--viewport must use WIDTHxHEIGHT, for example 1440x900");
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (width < 320 || height < 240 || width > 10000 || height > 10000) {
    throw new CliError("--viewport dimensions must be between 320x240 and 10000x10000");
  }
  return { width, height };
}

function parseInteger(value, option, minimum, maximum) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < minimum || number > maximum) {
    throw new CliError(`${option} must be an integer between ${minimum} and ${maximum}`);
  }
  return number;
}

function parseAnalyzeArguments(argumentsList) {
  const options = {
    url: null,
    cdp: null,
    target: null,
    viewport: null,
    responsive: false,
    reviewCommand: null,
    timeoutMs: 30_000,
    settleMs: 250,
    chromePath: null,
    headed: false,
    screenshots: true,
    json: false,
    structure: false,
    output: null,
    failOn: "none",
    help: false,
  };

  for (let index = 0; index < argumentsList.length; index++) {
    const argument = argumentsList[index];
    if (argument === "-h" || argument === "--help") options.help = true;
    else if (argument === "--headed") options.headed = true;
    else if (argument === "--responsive") options.responsive = true;
    else if (argument === "--review-command") options.reviewCommand = optionValue(argumentsList, index++, argument);
    else if (argument === "--no-screenshots") options.screenshots = false;
    else if (argument === "--json") options.json = true;
    else if (argument === "--structure") options.structure = true;
    else if (argument === "--url") options.url = optionValue(argumentsList, index++, argument);
    else if (argument === "--cdp") options.cdp = optionValue(argumentsList, index++, argument);
    else if (argument === "--target") options.target = optionValue(argumentsList, index++, argument);
    else if (argument === "--chrome") options.chromePath = optionValue(argumentsList, index++, argument);
    else if (argument === "--output") options.output = optionValue(argumentsList, index++, argument);
    else if (argument === "--viewport") options.viewport = parseViewport(optionValue(argumentsList, index++, argument));
    else if (argument === "--timeout") options.timeoutMs = parseInteger(optionValue(argumentsList, index++, argument), argument, 1, 600_000);
    else if (argument === "--settle") options.settleMs = parseInteger(optionValue(argumentsList, index++, argument), argument, 0, 60_000);
    else if (argument === "--fail-on") options.failOn = optionValue(argumentsList, index++, argument);
    else if (argument.startsWith("-")) throw new CliError(`Unknown option: ${argument}`);
    else if (options.url) throw new CliError(`Unexpected positional argument: ${argument}`);
    else options.url = argument;
  }

  if (!new Set(["none", "warn", "error"]).has(options.failOn)) {
    throw new CliError("--fail-on must be one of: none, warn, error");
  }
  if (options.target && !options.cdp) throw new CliError("--target requires --cdp");
  if (options.responsive && options.viewport) throw new CliError("--responsive cannot be combined with --viewport");
  if (options.reviewCommand && !options.screenshots) throw new CliError("--review-command requires screenshots. Remove --no-screenshots.");
  options.viewport ??= { width: 1440, height: 900 };
  if (options.cdp && options.chromePath) throw new CliError("--chrome cannot be combined with --cdp");
  if (options.cdp && options.headed) throw new CliError("--headed cannot be combined with --cdp");
  if (!options.help && !options.url && !options.cdp) {
    throw new CliError("analyze requires a URL or --cdp endpoint");
  }
  return options;
}

function normalizedUrl(input) {
  if (!input) return null;
  if (/^[a-z][a-z\d+.-]*:/i.test(input)) return new URL(input).href;
  if (/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(input)) {
    return new URL(`http://${input}`).href;
  }
  if (input.startsWith("/") || input.startsWith("./") || input.startsWith("../")) {
    return pathToFileURL(resolve(input)).href;
  }
  throw new CliError(`URL must include a scheme, or be localhost/local path: ${input}`);
}

function describeTargets(targets) {
  return targets.map((target) => `  ${target.targetId}  ${target.title || "(untitled)"}  ${target.url}`).join("\n");
}

async function chooseTarget(cdp, selector) {
  const { targetInfos } = await cdp.send("Target.getTargets");
  const pages = targetInfos.filter((target) => target.type === "page" && !target.url.startsWith("chrome://"));
  if (pages.length === 0) throw new CliError("No analyzable page targets found at the CDP endpoint");

  if (selector) {
    const needle = selector.toLowerCase();
    const matches = pages.filter((target) =>
      target.targetId.toLowerCase().includes(needle) ||
      target.title.toLowerCase().includes(needle) ||
      target.url.toLowerCase().includes(needle)
    );
    if (matches.length === 1) return matches[0];
    if (matches.length === 0) {
      throw new CliError(`--target did not match a page. Available targets:\n${describeTargets(pages)}`);
    }
    throw new CliError(`--target matched multiple pages:\n${describeTargets(matches)}`);
  }

  if (pages.length === 1) return pages[0];
  throw new CliError(`Multiple pages are open; select one with --target:\n${describeTargets(pages)}`);
}

function reachedThreshold(findings, threshold) {
  if (threshold === "none") return false;
  if (threshold === "error") return findings.some((finding) => finding.severity === "error");
  return findings.some((finding) => finding.severity === "warn" || finding.severity === "error");
}

// Labels and report files can contain page-provided terminal control sequences.
function singleLine(text) {
  return text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ");
}

function structureLines({ pageModel, viewport }) {
  const { rootId, nodes, relations } = pageModel;
  const byId = new Map(nodes.map(node => [node.id, node]));
  const outgoing = Map.groupBy(relations, relation => relation.from);
  const lines = [`Page structure (${viewport.width}×${viewport.height})`];
  const limit = 120;
  function visit(id, depth) {
    const node = byId.get(id);
    const name = node.name ? ` “${node.name.length > 64 ? node.name.slice(0, 63) + "…" : node.name}”` : "";
    const role = visualRole(node);
    const details = [node.visualType, node.purpose].filter(value => value && value !== node.type && value !== role);
    const links = outgoing.get(id) ?? [];
    for (const link of links.slice(0, 3)) details.push(`${link.type} [${link.to}]`);
    if (links.length > 3) details.push(`+${links.length - 3} relations`);
    details.push(node.confidence);
    lines.push(`${"  ".repeat(depth)}[${id}] ${role}${name} (${details.join(", ")})`);
    for (const child of node.childIds) {
      if (lines.length > limit) break;
      visit(child, depth + 1);
    }
  }
  visit(rootId, 0);
  if (nodes.length > limit) lines.push(`… ${nodes.length - limit} additional nodes in the JSON report`);
  return lines;
}

function humanReport(report, { output, structure }) {
  const counts = report.summary.findingCounts;
  const lines = [
    `UXly ${report.score}/100 — ${report.title || report.url}`,
    `${counts.error} errors, ${counts.warn} warnings, ${counts.info} info — ${report.contrastMethod}`,
  ];
  lines.push(Object.entries(report.scoring.dimensions).map(([name, part]) => `${name} ${part.score}`).join(" · "));
  const { pairedElements, fallbackElements, unverifiedElements } = report.contrastCoverage;
  lines.push(`Contrast evidence  ${pairedElements} pixel pairs, ${fallbackElements} estimates, ${unverifiedElements} unverified`);
  const offscreen = report.analyses.unverifiedPadding.length;
  if (offscreen) lines.push(`Padding  ${offscreen} offscreen candidates excluded from scoring`);
  if (report.scoring.cap) lines.push(report.scoring.cap.reason);
  if (report.viewportReports) {
    for (const view of report.viewportReports) {
      const { error, warn } = view.summary.findingCounts;
      lines.push(`${view.viewport.width}×${view.viewport.height}  ${view.score}/100  ${error} errors, ${warn} warnings`);
    }
    lines.push(`Lowest-scoring viewport (${report.execution.viewport.width}px)`);
  }
  for (const finding of report.findings.slice(0, 20)) {
    lines.push(`${finding.severity.toUpperCase().padEnd(5)} ${finding.category}: ${finding.message}`);
  }
  if (report.findings.length > 20) lines.push(`… ${report.findings.length - 20} additional findings in the JSON report`);
  for (const view of report.viewportReports ?? [report]) {
    if (structure) lines.push(...structureLines(view));
    for (const observation of view.review?.observations ?? []) {
      lines.push(`REVIEW ${view.viewport.width}px [${observation.evidence.join(", ")}] ${observation.message}`);
    }
  }
  if (output) lines.push(`Report: ${resolve(output)}`);
  return lines.map(singleLine).join("\n");
}

async function writeOutputs(report, options) {
  const serialized = JSON.stringify(report);
  if (options.output) {
    const outputPath = resolve(options.output);
    await mkdir(dirname(outputPath), { recursive: true });
    await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`);
  }
  if (options.json) process.stdout.write(`${serialized}\n`);
  else process.stdout.write(`${humanReport(report, options)}\n`);
}

async function runCompare(args) {
  if (args.includes("--help") || args.includes("-h")) {
    process.stdout.write(`${compareHelp}\n`);
    return 0;
  }
  const files = args.filter(arg => arg !== "--json");
  const unknown = files.find(arg => arg.startsWith("-"));
  if (unknown) throw new CliError(`Unknown option: ${unknown}`);
  if (files.length < 2) throw new CliError("compare requires at least two JSON reports");
  const reports = [];
  for (const file of files) {
    const text = await readFile(file, "utf8");
    try {
      reports.push(JSON.parse(text));
    } catch {
      throw new Error(`Invalid JSON in ${file}`);
    }
  }
  const result = comparePageModels(reports);
  if (args.includes("--json")) {
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return 0;
  }
  const { patterns, findings } = result;
  const lines = [`UXly comparison — ${patterns.length} pattern${patterns.length === 1 ? "" : "s"}, ` +
    `${findings.length} difference${findings.length === 1 ? "" : "s"}`];
  if (!patterns.length) lines.push("No consistent pattern across at least three distinct page URLs.");
  for (const { region, context, slots, support, sampleSize } of patterns) {
    lines.push(`${region} in ${context} (${support}/${sampleSize})  ${slots.join(", ")}`);
  }
  for (const item of findings) {
    lines.push(`INFO ${item.category} ${item.url} [${item.componentId}]  ${item.message}`);
  }
  process.stdout.write(lines.map(singleLine).join("\n") + "\n");
  return 0;
}

async function runAnalyze(options) {
  const startedAt = Date.now();
  const url = normalizedUrl(options.url);
  let profileDirectory;
  let launchedBrowser;
  let cdp;
  let target;
  let createdTarget = false;
  let sessionId;

  try {
    let webSocketUrl;
    let browserMode;
    if (options.cdp) {
      webSocketUrl = await resolveCdpWebSocket(options.cdp);
      browserMode = "cdp";
    } else {
      const executable = await findChromium(options.chromePath);
      profileDirectory = await mkdtemp(resolve(tmpdir(), "uxly-chromium-"));
      launchedBrowser = await launchChromium({
        executable,
        profileDirectory,
        headed: options.headed,
        width: options.viewport.width,
        height: options.viewport.height,
      });
      webSocketUrl = launchedBrowser.webSocketUrl;
      browserMode = "launched-chromium";
    }

    cdp = new CdpClient(webSocketUrl);
    await cdp.ready();

    if (url) {
      target = await cdp.send("Target.createTarget", { url: "about:blank" });
      target = { targetId: target.targetId, title: "", url };
      createdTarget = true;
    } else {
      target = await chooseTarget(cdp, options.target);
    }

    const attached = await cdp.send("Target.attachToTarget", { targetId: target.targetId, flatten: true });
    sessionId = attached.sessionId;
    await cdp.send("Page.enable", {}, sessionId);
    await cdp.send("Runtime.enable", {}, sessionId);
    await cdp.send("Page.bringToFront", {}, sessionId);
    const viewports = [{ ...options.viewport, mobile: false }];
    if (options.responsive) {
      viewports.push({ width: 768, height: 1024, mobile: false }, { width: 390, height: 844, mobile: true });
    }
    const layouts = [];
    const views = [];
    // Keep the same page state and compare each width to its wider peers.
    for (const viewport of viewports) {
      await cdp.send("Emulation.setDeviceMetricsOverride", { ...viewport, deviceScaleFactor: 1 }, sessionId);
      if (url && !views.length) {
        const navigation = await cdp.send("Page.navigate", { url }, sessionId);
        if (navigation.errorText) throw new Error(`Navigation failed: ${navigation.errorText}`);
      }
      await waitForDocument(cdp, sessionId, options.timeoutMs);
      await settleDocument(cdp, sessionId, options.settleMs);
      if (options.responsive) layouts.push({ viewport, layout: await captureLayout(cdp, sessionId) });
      let screenshot;
      const view = await analyzePage(cdp, sessionId, {
        screenshots: options.screenshots,
        layoutFindings: options.responsive ? compareLayouts(layouts).at(-1) : [],
        onScreenshot: png => { screenshot = png; },
      });
      if (options.reviewCommand) {
        view.review = await reviewPage(cdp, sessionId, view, screenshot, options.reviewCommand);
      }
      views.push({ ...view, viewport });
    }
    const worst = views.reduce((lowest, view) => view.score < lowest.score ? view : lowest);
    const report = {
      schemaVersion: "1.0",
      uxlyVersion: packageMetadata.version,
      ...worst,
      ...(options.responsive ? { viewportReports: views } : {}),
      execution: {
        browserMode,
        viewport: worst.viewport,
        screenshots: options.screenshots,
        elapsedMs: Date.now() - startedAt,
      },
    };
    await writeOutputs(report, options);
    return views.some(view => reachedThreshold(view.findings, options.failOn)) ? 1 : 0;
  } finally {
    if (sessionId && options.cdp) {
      await cdp.send("Emulation.clearDeviceMetricsOverride", {}, sessionId).catch(() => {});
    }
    if (createdTarget && options.cdp && target) {
      await cdp.send("Target.closeTarget", { targetId: target.targetId }).catch(() => {});
    }
    if (launchedBrowser && cdp) await cdp.send("Browser.close").catch(() => {});
    cdp?.close();
    await waitForProcessExit(launchedBrowser?.process);
    if (launchedBrowser?.process?.exitCode === null) launchedBrowser.process.kill("SIGTERM");
    if (profileDirectory) {
      await rm(profileDirectory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  }
}

async function main(argumentsList) {
  if (argumentsList.length === 0 || argumentsList[0] === "--help" || argumentsList[0] === "-h" || argumentsList[0] === "help") {
    process.stdout.write(`${globalHelp}\n`);
    return 0;
  }
  if (argumentsList[0] === "--version" || argumentsList[0] === "-v") {
    process.stdout.write(`${packageMetadata.version}\n`);
    return 0;
  }
  if (argumentsList[0] === "compare") return await runCompare(argumentsList.slice(1));
  if (argumentsList[0] !== "analyze") throw new CliError(`Unknown command: ${argumentsList[0]}`);
  const options = parseAnalyzeArguments(argumentsList.slice(1));
  if (options.help) {
    process.stdout.write(`${analyzeHelp}\n`);
    return 0;
  }
  return await runAnalyze(options);
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`uxly: ${error.message.split("\n").map(singleLine).join("\n")}\n`);
  if (error instanceof CliError) {
    const command = process.argv[2] === "compare" ? "compare" : "analyze";
    process.stderr.write(`Run "uxly ${command} --help" for usage.\n`);
  }
  process.exitCode = 2;
}
