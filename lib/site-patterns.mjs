// One slot per role keeps row and menu lengths out of the comparison.
const regions = new Set(["header", "footer", "sidebar", "panel", "card", "dialog", "toolbar"]);
const wrappers = new Set(["container", "group", "panel-header", "panel-body", "panel-footer"]);
const bodies = new Set(["list", "table", "data-grid", "chart", "form"]);
const slots = new Set(["logo", "heading", "navigation", "search-input", "menu", "user-menu",
  "toolbar", "tab-bar", ...bodies, "pagination", "button", "button-group", "primary-action", "dropdown"]);

export function visualRole(node) {
  if (["search-input", "bottom-bar", "popover", "header", "toolbar", "pagination"].includes(node.visualType)) return node.visualType;
  if (["article", "section", "container", "group"].includes(node.type) && ["card", "panel"].includes(node.visualType)) {
    return node.visualType;
  }
  return node.type;
}

function kind(node) {
  if (["pagination", "logo", "user-menu", "primary-action"].includes(node.purpose)) return node.purpose;
  return visualRole(node);
}

function ambiguousToolbar(parts) {
  const toolbars = parts.filter(node => visualRole(node) === "toolbar");
  const content = parts.filter(node => bodies.has(node.type));
  if (!toolbars.length || !content.length) return false;
  if (toolbars.length !== 1 || content.length !== 1) return true;
  // Side-by-side controls have no meaningful above/below order.
  const a = toolbars[0].rect, b = content[0].rect;
  const overlap = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  return overlap < Math.min(a.width, b.width) / 2 || (a.bottom > b.top && b.bottom > a.top);
}

// Taller buttons often start above their neighboring links. Read each
// overlapping row left to right before comparing the order of roles.
function orderedSlots(parts) {
  const rows = [];
  let bottom = -Infinity;
  for (const part of parts.sort((a, b) => a.rect.top - b.rect.top)) {
    if (part.rect.top >= bottom) {
      rows.push([]);
      bottom = part.rect.bottom;
    }
    rows.at(-1).push(part);
    bottom = Math.min(bottom, part.rect.bottom);
  }
  const ordered = rows.flatMap(row => row.sort((a, b) => a.rect.left - b.rect.left));
  return [...new Set(ordered.map(kind))];
}

function samples(model) {
  if (model?.version !== 1 || !Array.isArray(model.nodes)) {
    throw new Error("Expected pageModel version 1. Re-run uxly analyze on each page.");
  }
  const invalid = () => { throw new Error("Invalid pageModel component tree"); };
  const nodes = new Map();
  for (const node of model.nodes) {
    if (!node?.id || nodes.has(node.id) || typeof node.type !== "string" || !Array.isArray(node.childIds)) invalid();
    if (node.id !== model.rootId && !["left", "right", "top", "bottom", "width", "height"]
      .every(key => Number.isFinite(node.rect?.[key]))) invalid();
    nodes.set(node.id, node);
  }
  const root = nodes.get(model.rootId);
  if (root?.type !== "page" || root.parentId != null) invalid();

  const byRegion = new Map();
  const queue = [{ node: root, context: "page" }];
  const seen = new Set();
  for (const { node, context } of queue) {
    if (seen.has(node)) invalid();
    seen.add(node);
    const type = kind(node);
    if (regions.has(type)) {
      const key = JSON.stringify([context, type]);
      // Repeated panels in the same context have no unique cross-page identity.
      byRegion.set(key, byRegion.has(key) ? null : { context, region: type, node });
    }
    for (const id of node.childIds) {
      const child = nodes.get(id);
      if (!child || child.parentId !== node.id) invalid();
      queue.push({ node: child, context: wrappers.has(type) ? context : type });
    }
  }
  if (seen.size !== nodes.size) invalid();

  const result = [];
  for (const [key, entry] of byRegion) {
    if (!entry) continue;
    const { context, region, node } = entry;
    const children = [...node.childIds];
    const parts = [];
    for (const id of children) {
      const child = nodes.get(id);
      const type = kind(child);
      if (wrappers.has(type)) {
        for (const nested of child.childIds) children.push(nested);
      } else if (slots.has(type)) parts.push(child);
    }
    if (ambiguousToolbar(parts)) continue;
    // CSS can reverse the order of the DOM. Use the actual rendered order.
    const types = orderedSlots(parts);
    if (types.length) result.push({ key, context, region, componentId: node.id, slots: types });
  }
  return result;
}

function drift(expected, actual) {
  const missing = expected.filter(type => !actual.includes(type));
  // Removing the main content can indicate an entirely different kind of page.
  if (missing.length === 1 && actual.length === expected.length - 1 && !bodies.has(missing[0])) {
    return `no ${missing[0]} slot`;
  }
  if (missing.length || actual.length !== expected.length || !expected.includes("toolbar")) return null;
  const crossed = expected.find(type => bodies.has(type) &&
    (expected.indexOf("toolbar") < expected.indexOf(type)) !== (actual.indexOf("toolbar") < actual.indexOf(type)));
  if (crossed) return `the toolbar and ${crossed} in a different order`;
}

export function comparePageModels(reports) {
  let site, size;
  const pages = [];
  for (const report of reports) {
    if (typeof report?.url !== "string") throw new Error("Expected a UXly report with a page URL");
    if (report.viewportReports) throw new Error("Use single-viewport reports without --responsive");
    const url = new URL(report.url);
    if (!["http:", "https:", "file:"].includes(url.protocol)) throw new Error("Expected HTTP(S) or local file URLs");
    const origin = url.protocol === "file:" ? new URL(".", url).href : url.origin;
    site ??= origin;
    if (site !== origin) throw new Error("Use reports from the same origin or local directory");
    const { width, height, mobile } = report.viewport ?? {};
    const viewport = JSON.stringify([width, height, mobile]);
    size ??= viewport;
    if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0 ||
        typeof mobile !== "boolean" || size !== viewport) {
      throw new Error("Use reports with the same viewport width, height and mobile mode");
    }
    pages.push({ url: url.href, samples: samples(report.pageModel) });
  }

  // Each URL casts at most one vote. Exclude inconsistent repeat captures.
  const votes = [];
  for (const [url, copies] of Map.groupBy(pages, page => page.url)) {
    const all = copies.flatMap(page => page.samples);
    for (const group of Map.groupBy(all, sample => sample.key).values()) {
      if (group.length !== copies.length || group.some(row => row.slots.join() !== group[0].slots.join())) continue;
      votes.push({ ...group[0], url });
    }
  }

  const patterns = [], findings = [];
  for (const rows of Map.groupBy(votes, vote => vote.key).values()) {
    const groups = Map.groupBy(rows, row => row.slots.join());
    const majority = [...groups.values()].find(group => group.length >= 3 && group.length >= rows.length * 0.75);
    if (!majority) continue;
    const { region, context, slots } = majority[0];
    const pattern = { region, context, slots, support: majority.length, sampleSize: rows.length };
    patterns.push(pattern);
    for (const row of rows) {
      const difference = drift(slots, row.slots);
      if (!difference) continue;
      findings.push({
        severity: "info", category: "component-structure-drift", url: row.url, componentId: row.componentId,
        message: `The ${region} in ${context} has ${difference}. ${majority.length} of ${rows.length} pages use ${slots.join(", ")}. Check whether this variation is intentional.`,
        evidence: { ...pattern, observedSlots: row.slots, referenceUrls: majority.slice(0, 3).map(other => other.url) },
      });
    }
  }
  return { patterns, findings };
}
