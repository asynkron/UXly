const bounds = ["left", "top", "width", "height", "right", "bottom"];

// Check the public report without relying on DOM access or a specific page layout.
export function checkPageModel(report) {
  const model = report?.pageModel;
  if (model?.version !== 1 || !Array.isArray(model.nodes)) return ["Missing or invalid pageModel v1"];
  const errors = [];
  const index = new Map(), counts = new Map();
  for (const [i, node] of model.nodes.entries()) {
    const id = node?.id;
    if (typeof id !== "string" || !id.trim()) {
      errors.push(`Missing ID at node ${i}`);
      continue;
    }
    if (index.has(id)) errors.push(`Duplicate node ID ${id}`);
    index.set(id, node);
    if (typeof node.type !== "string" || !node.type || !Array.isArray(node.childIds)) errors.push(`Invalid node shape at ${id}`);
    if (!bounds.every(key => Number.isFinite(node.rect?.[key]))) errors.push(`Invalid bounds at ${id}`);
    if (!node.confidence || !Array.isArray(node.evidence) || !node.evidence.length) {
      errors.push(`Missing confidence or evidence at ${id}`);
    }
    if (id !== model.rootId) counts.set(node.type, (counts.get(node.type) ?? 0) + 1);
  }
  const root = index.get(model.rootId);
  if (root?.type !== "page" || root.parentId !== null) errors.push("Invalid page root");
  const actual = report.summary?.componentCounts;
  if (!actual) errors.push("Missing component counts");
  else for (const type of new Set([...counts.keys(), ...Object.keys(actual)])) {
    if (actual[type] !== counts.get(type)) errors.push(`Incorrect component count for ${type}`);
  }

  // Traverse iteratively so corrupt or very deep trees cannot exhaust the stack.
  const pending = [model.rootId], seen = new Set();
  for (const id of pending) {
    const node = index.get(id);
    if (!node) {
      errors.push(`Missing node ${id}`);
      continue;
    }
    if (seen.has(id)) {
      errors.push(`Cycle or repeated child at ${id}`);
      continue;
    }
    seen.add(id);
    if (!Array.isArray(node.childIds)) continue;
    for (const [i, childId] of node.childIds.entries()) {
      const child = index.get(childId);
      if (child?.parentId !== id) errors.push(`Wrong parent for ${childId} under ${id}`);
      if (child?.previousSibling && child.previousSibling.id !== node.childIds[i - 1]) {
        errors.push(`Wrong previous sibling for ${childId}`);
      }
      pending.push(childId);
    }
  }
  if (seen.size !== index.size) errors.push("Unreachable nodes or disconnected cycle");

  if (!Array.isArray(model.relations)) errors.push("Missing relations");
  else for (const edge of model.relations) {
    if (!index.has(edge?.from) || !index.has(edge.to) || edge.from === edge.to) {
      errors.push(`Invalid relation ${edge?.from} ${edge?.type} ${edge?.to}`);
    }
  }
  // uxlyId denotes a DOM element, which may have no component of its own.
  if (!Array.isArray(report.findings)) errors.push("Missing findings");
  else for (const [i, finding] of report.findings.entries()) {
    if (!finding || typeof finding !== "object") {
      errors.push(`Invalid finding at ${i}`);
      continue;
    }
    for (const key of ["componentId", "toolbarId", "bodyId", "panelId", "tableId"]) {
      if (finding[key] !== undefined && !index.has(finding[key])) errors.push(`Missing ${key} ${finding[key]} in finding ${i}`);
    }
    if (finding.buttonIds !== undefined && (!Array.isArray(finding.buttonIds) || finding.buttonIds.some(id => !index.has(id)))) {
      errors.push(`Invalid button targets in finding ${i}`);
    }
  }

  const projected = new Set();
  const queue = [{ node: root, children: report.visualUnits }];
  for (const { node, children } of queue) {
    if (!Array.isArray(children) || !Array.isArray(node?.childIds) || node.childIds.length !== children.length ||
        children.some((unit, i) => unit?.uxlyId !== node.childIds[i])) {
      errors.push(`visualUnits child mismatch at ${node?.id}`);
    }
    if (!Array.isArray(children)) continue;
    for (const unit of children) {
      const id = unit?.uxlyId, target = index.get(id);
      if (!target || target === root || projected.has(id)) {
        errors.push(`Unknown or duplicate visualUnits ID ${id}`);
        continue;
      }
      projected.add(id);
      if (unit.type !== target.type || unit.selector !== target.selector ||
          !bounds.every(key => unit.rect?.[key] === target.rect?.[key])) errors.push(`visualUnits mismatch at ${id}`);
      const members = Array.isArray(unit.children) &&
        unit.children.reduce((sum, child) => sum + child?.memberCount, unit.ownMemberCount);
      if (!Number.isInteger(unit.ownMemberCount) || unit.ownMemberCount < 0 ||
          !Number.isInteger(members) || members !== unit.memberCount ||
          !Array.isArray(unit.members) || unit.members.length > members) errors.push(`Invalid member count at ${id}`);
      queue.push({ node: target, children: unit.children });
    }
  }
  if (projected.size !== index.size - 1) errors.push("Incomplete visualUnits projection");
  return errors;
}
