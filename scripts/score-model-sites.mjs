import { readFile } from "node:fs/promises";
import { join } from "node:path";

const roles = ["sidebar", "search", "header", "dialog"];
const frameworkRoles = [...roles, "metrics", "tablebar"];

// Compare the screenshot with visible roles only. A 390px device can show
// a scaled desktop layout, so use the captured CSS viewport for clipping.
export function visibleRoles({ nodes }, width, height, frameworks = false) {
  const visible = nodes.filter(({ rect: r }) =>
    Math.min(width, r.right) - Math.max(0, r.left) >= 8 &&
    Math.min(height, r.bottom) - Math.max(0, r.top) >= 8);
  const result = {
    sidebar: visible.filter(n => n.visualType === "sidebar").length,
    search: Number(visible.some(n => n.visualType === "search-input")),
    header: Number(visible.some(n => ["header", "top-bar"].includes(n.visualType) &&
      n.rect.width >= width * 0.55 && n.rect.top <= height * 0.4)),
    dialog: Number(visible.some(n => n.visualType === "dialog")),
  };
  if (frameworks) {
    result.metrics = visible.filter(({ purpose, rect: r }) => purpose === "metric" &&
      r.top >= 0 && r.left >= 0 && r.bottom <= height && r.right <= width).length;
    const tables = visible.filter(n => n.type === "table" || n.type === "data-grid");
    result.tablebar = Number(visible.some(({ visualType, rect: bar }) => visualType === "toolbar" &&
      tables.some(({ rect: table }) => table.top >= bar.bottom - 1 && table.top - bar.bottom <= 32 &&
        Math.min(bar.right, table.right) - Math.max(bar.left, table.left) >= bar.width / 2)));
  }
  return result;
}

export function scoreViews(views) {
  const fields = views.some(v => "metrics" in v.expected) ? frameworkRoles : roles;
  return fields.map(role => {
    const known = views.filter(v => v.expected[role] != null && v.expected[role] !== "?");
    const positive = known.filter(v => Number(v.expected[role]) > 0);
    const matches = v => v.actual[role] === Number(v.expected[role]);
    return {
      role, reviewed: known.length, correct: known.filter(matches).length,
      present: positive.length, exactWhenPresent: positive.filter(matches).length,
      falsePositives: known.filter(v => v.expected[role] === "0" && !matches(v)).length,
    };
  });
}

export async function review(directory) {
  const load = async name => JSON.parse(await readFile(join(directory, name + ".json"), "utf8"));
  const { results } = await load("summary");
  const captures = new Map(results.map(row => [row.key, row]));
  const labels = await readFile(join(directory, "review.tsv"), "utf8");
  const views = [], seen = new Set();
  for (const line of labels.split(/\r?\n/)) {
    if (!line) continue;
    const [key, state, ...fields] = line.split("\t");
    const row = captures.get(key);
    if (!row || seen.has(key)) throw Error("Unknown or duplicate capture " + key);
    seen.add(key);
    if (!state || ["gate", "partial"].includes(state)) continue;
    const frameworks = row.group === "frameworks";
    const checks = frameworks ? frameworkRoles : roles;
    if (!["page", "banner", "overlay", "login"].includes(state) || fields.length < checks.length ||
        checks.some((role, i) => !(["sidebar", "metrics"].includes(role) ? /^(?:\d+|\?)$/ : /^[01?]$/).test(fields[i]))) {
      throw Error("Invalid review for " + key);
    }
    if (row.state !== "captured") continue;
    const { pageModel } = await load(key);
    const actual = visibleRoles(pageModel, row.width, row.height, frameworks);
    const expected = Object.fromEntries(checks.map((role, i) => [role, fields[i]]));
    const differences = checks.filter(role => expected[role] !== "?" && Number(expected[role]) !== actual[role]);
    views.push({ key, state, expected, actual, differences });
  }
  return views;
}
