import { evaluate } from "./cdp.mjs";

// Runs in the page. A form's identity uses field names and types, never values.
function inspectLayout() {
  const width = document.documentElement.clientWidth;
  const height = innerHeight;
  function visible(el) {
    if (el.closest('[hidden], [inert], [aria-hidden="true"]') ||
        !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const r = el.getBoundingClientRect();
    // Include content below the fold. Ignore off-canvas drawers and skip links.
    return r.width > 2 && r.height > 2 && r.right > 0 && r.left < width && r.bottom + scrollY > 0;
  }

  const forms = [];
  const imageSubmitters = Array.from(document.querySelectorAll('input[type="image"]')).filter(visible);
  for (const form of document.forms) {
    const formName = form.getAttribute("id") || form.getAttribute("name") || "";
    const controls = Array.from(form.elements).filter(visible);
    const fields = controls.filter(el => el.matches("input, select, textarea") &&
      !["button", "reset", "submit", "image"].includes(el.type) && !el.matches(":disabled"));
    if (!fields.length) continue;
    const names = fields.map(el => [el.name || el.id, el.type]);
    if (!formName && !names.some(([name]) => name)) continue;
    // form.elements includes external submitters, but excludes image inputs.
    const submit = controls.some(el => el.type === "submit") ||
      imageSubmitters.some(el => el.form === form);
    const alternate = controls.some(el => el.type === "button") ||
      Array.from(form.querySelectorAll('[role="button"], a[href]')).some(visible);
    forms.push({ key: JSON.stringify([formName, names.sort()]),
      label: (formName || names.find(([name]) => name)[0]).slice(0, 64),
      fields: fields.length, submit, alternate });
    if (forms.length === 30) break;
  }

  const headings = Array.from(document.querySelectorAll('h1, [role="heading"][aria-level="1"]'))
    .filter(el => visible(el) && (el.textContent.trim() || el.getAttribute("aria-label") || el.querySelector("img[alt]"))).length;
  const menu = Array.from(document.querySelectorAll('header button, nav button, [aria-expanded], [aria-haspopup="menu"], summary'))
    .some(el => visible(el) && el.getBoundingClientRect().top + scrollY < height / 3);
  let links = 0, navPercent = 0;
  for (const nav of document.querySelectorAll('nav, [role="navigation"]')) {
    if (nav.closest("article, aside, footer, dialog") || !visible(nav)) continue;
    const r = nav.getBoundingClientRect();
    if (r.top + scrollY > height / 4 || r.bottom <= 0) continue;
    const count = Array.from(nav.querySelectorAll("a[href]")).filter(visible).length;
    links = Math.max(links, count);
    if (count < 3 || r.width < width * 0.75 || nav.querySelector('[aria-expanded="true"]')) continue;
    const covered = Math.min(height, r.bottom) - Math.max(0, r.top);
    navPercent = Math.max(navPercent, Math.round(100 * covered / height));
  }
  return { forms, headings, links, menu, navPercent };
}

export function captureLayout(cdp, sessionId) {
  return evaluate(cdp, sessionId, `(${inspectLayout})()`);
}

export function compareLayouts(layouts) {
  const widest = [...layouts].sort((a, b) => b.viewport.width - a.viewport.width);
  return layouts.map(({ viewport, layout }) => {
    const issues = [];
    if (layout.navPercent >= 50) {
      issues.push({ category: "oversized-navigation", severity: "warn",
        message: `Top navigation occupies ${layout.navPercent}% of the ${viewport.height}px viewport. Check how much page content remains visible.` });
    }

    // A duplicated or replaced form cannot be matched reliably across widths.
    for (const form of layout.forms) {
      if (form.submit || form.alternate || layout.forms.filter(f => f.key === form.key).length !== 1) continue;
      const peer = widest.find(other => {
        if (other.viewport.width === viewport.width) return false;
        const matches = other.layout.forms.filter(f => f.key === form.key);
        return matches.length === 1 && matches[0].submit;
      });
      if (peer) {
        issues.push({ category: "responsive-missing-submit", severity: form.fields > 1 ? "warn" : "info",
          message: `Form "${form.label}" has a visible submit control at ${peer.viewport.width}px but none at ${viewport.width}px. Check how users submit the form at this width.` });
      }
    }

    const wide = widest[0];
    if (viewport.width < wide.viewport.width) {
      if (wide.layout.links >= 3 && !layout.links && !layout.menu) {
        issues.push({ category: "responsive-missing-navigation", severity: "info",
          message: `Top navigation links visible at ${wide.viewport.width}px are absent at ${viewport.width}px. Check for an alternative menu.` });
      }
      if (wide.layout.headings && !layout.headings) {
        issues.push({ category: "responsive-missing-heading", severity: "info",
          message: `A level-one heading is visible at ${wide.viewport.width}px but none is visible at ${viewport.width}px. Verify the page title is still clear.` });
      }
    }
    return issues;
  });
}
