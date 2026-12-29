import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

// Keep measurements independent of UXly's score, severities and findings.
function profile(id, report) {
  const { consistency, totalElementsAnalyzed: elements, analyses, viewport } = report;
  const metrics = analyses.visualHierarchy?.metrics;
  if (!metrics || !(elements > 0) || !viewport?.width || !viewport.height) {
    throw new Error(`${id} is missing the viewport or a rendered element inventory`);
  }
  const { page, viewport: screen } = analyses.frequencies ?? {};
  if (!page?.elements || !screen?.elements) {
    throw new Error(`${id} is missing frequency counts. Re-run the site capture.`);
  }
  const headingCounts = Object.values(page.headingGroups);
  const repeatedHeadings = headingCounts.reduce((n, count) => n + (count > 1 ? count : 0), 0);
  const properties = consistency.text?.properties;
  const perMP = 1e6 / (viewport.width * viewport.height);
  const count = key => page.tags[key] ?? 0;
  const pct = n => 100 * n / page.elements;
  return {
    id, elements, contentElements: page.elements, viewportElements: screen.elements,
    headings: headingCounts.reduce((n, count) => n + count, 0),
    repeatedHeadings, repeatedHeadingsPct: pct(repeatedHeadings),
    textElements: page.textElements, textPct: pct(page.textElements),
    anchors: count("a"), buttons: count("button"), images: count("img"), tables: count("table"),
    targets: page.pointerTargets, targetsPct: pct(page.pointerTargets),
    viewportTargetsPerMP: screen.pointerTargets * perMP,
    viewportElementsPerMP: screen.elements * perMP,
    textBlocksPerMP: metrics.textBlocks * perMP,
    imagesPerMP: metrics.imageCount * perMP,
    whitespacePct: metrics.whitespacePercent,
    alignedImagesPct: metrics.imageCount >= 2 ? metrics.alignedImagePercent : null,
    competingImages: metrics.competingImages,
    textColors: properties?.color.variants.length ?? null,
    fontSizeBits: properties ? properties.fontSize.variants.reduce((bits, v) => {
      const p = v.count / consistency.text.elementCount;
      return bits - p * Math.log2(p);
    }, 0) : null,
    tags: page.tags,
  };
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return (sorted[middle] + sorted[sorted.length - 1 - middle]) / 2;
}

async function load(path) {
  const files = (await readdir(path)).filter(file => file.endsWith(".json") && !file.endsWith(".evidence.json")).sort();
  if (!files.length) throw new Error(`No reports in ${path}`);
  const rows = new Map();
  for (const file of files) {
    const report = JSON.parse(await readFile(join(path, file), "utf8"));
    const { width, height, mobile } = report.viewport ?? {};
    if (width !== 1440 || height !== 900 || mobile !== false) {
      throw new Error(`${file} must be a desktop 1440 × 900 site report`);
    }
    const id = file.slice(0, -5);
    rows.set(id, profile(id, report));
  }
  return rows;
}

function summarize(rows) {
  const fields = {};
  for (const key of Object.keys(rows[0]).filter(k => k !== "id" && k !== "tags")) {
    const values = rows.map(r => r[key]).filter(Number.isFinite);
    if (values.length) fields[key] = { n: values.length, median: median(values),
      min: Math.min(...values), max: Math.max(...values) };
  }
  return { pages: rows.length, withRepeatedHeadings: rows.filter(r => r.repeatedHeadings > 0).length, fields };
}

// Measure prevalence and typical frequency independently. A page with 600
// links should have the same weight as a page with one link.
function tagFrequencies(groups) {
  const tags = new Set(Object.values(groups).flat().flatMap(row => Object.keys(row.tags)));
  return Object.fromEntries([...tags].sort().map(tag => {
    const stats = {};
    for (const [name, rows] of Object.entries(groups)) {
      const counts = rows.map(r => Object.hasOwn(r.tags, tag) ? r.tags[tag] : 0);
      stats[name] = {
        present: counts.filter(n => n > 0).length,
        pages: rows.length,
        medianPerHundred: median(counts.map((n, i) => n * 100 / rows[i].contentElements)),
      };
    }
    return [tag, stats];
  }));
}

async function compare(referenceDir, challengeDir, otherDir) {
  const refs = [...(await load(referenceDir)).values()];
  const challenges = await load(challengeDir);
  function get(id) {
    if (!challenges.has(id)) throw new Error(`Missing challenge page ${id}`);
    return challenges.get(id);
  }
  const pairs = ["home", "news", "tickets", "survey"].map(id => {
    const before = get(id + "-before"), after = get(id + "-after");
    return { before, after, changePct: 100 * (after.elements / before.elements - 1) };
  });
  const problems = [...pairs.map(p => p.before), get("inyerface"), get("inyerface-form"), get("arngren")];
  const repaired = pairs.map(p => p.after);
  const additional = otherDir ? [...(await load(otherDir)).values()] : [];
  const controls = [get("yale"), get("berkshire")];
  return {
    reference: summarize(refs),
    challenges: summarize(problems),
    withoutArngren: summarize(problems.slice(0, -1)),
    repaired: summarize(repaired),
    tagFrequencies: tagFrequencies({ reference: refs, challenges: problems, repaired, additional, controls }),
    medianPairedChangePct: median(pairs.map(p => p.changePct)),
    pairs, references: refs, experiments: problems.slice(-3),
    controls,
    additional,
  };
}

try {
  const args = process.argv.slice(2);
  if (![2, 3].includes(args.length)) throw new Error("Usage: node scripts/patterns.mjs <reference-dir> <challenge-dir> [additional-dir]");
  const report = await compare(...args);
  console.log(JSON.stringify(report, (_, v) => typeof v === "number" ? +v.toFixed(3) : v, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
