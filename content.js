(function uxlyAnalyze() {
  "use strict";

  // IDs belong to one analysis pass. Reusing them after live DOM changes can
  // create duplicates and point report findings at the wrong element.
  document.querySelectorAll("[data-uxly-id]").forEach((el) => el.removeAttribute("data-uxly-id"));

  const IGNORED_TAGS = new Set([
    "SCRIPT", "STYLE", "NOSCRIPT", "META", "LINK", "HEAD", "HTML", "BR", "HR",
    "SVG", "PATH", "CIRCLE", "RECT", "LINE", "POLYGON", "POLYLINE", "ELLIPSE",
    "G", "DEFS", "CLIPPATH", "USE", "SYMBOL", "TEXT", "TSPAN",
  ]);

  const EDGE_TOLERANCE = 2;
  const INTERACTIVE_TAGS = new Set(["button", "a", "input", "select", "textarea"]);
  const INTERACTIVE_ROLES = new Set(["button", "link", "tab", "menuitem", "checkbox", "radio", "switch"]);

  // ─── Utility ──────────────────────────────────────────────

  function isVisible(el) {
    if (el.offsetWidth === 0 && el.offsetHeight === 0) return false;
    // Computed opacity on a child doesn't include an invisible ancestor.
    if (el.checkVisibility) return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    const s = getComputedStyle(el);
    if (s.display === "none" || s.visibility === "hidden" || s.opacity === "0") return false;
    return true;
  }

  let _uxlyIdCounter = 0;
  const _uxlyAssignedElements = new Map();
  function getSelector(el) {
    // Keep identity stable when a live page replaces or drops attributes.
    if (!_uxlyAssignedElements.has(el)) {
      const id = String(++_uxlyIdCounter);
      _uxlyAssignedElements.set(el, id);
      el.setAttribute("data-uxly-id", id);
    }
    // Build a human-readable label (for display only)
    let label = el.tagName.toLowerCase();
    if (el.className && typeof el.className === "string") {
      const cls = el.className.trim().split(/\s+/).slice(0, 2).map(c => "." + CSS.escape(c)).join("");
      label += cls;
    }
    return label;
  }

  function getUxlyId(el) {
    return _uxlyAssignedElements.get(el) || "";
  }

  function roundRect(r) {
    return {
      top: Math.round(r.top), left: Math.round(r.left),
      bottom: Math.round(r.bottom), right: Math.round(r.right),
      width: Math.round(r.width), height: Math.round(r.height),
    };
  }

  function rectsOverlapOrAdjacent(a, b, tol) {
    return !(a.right + tol < b.left || b.right + tol < a.left ||
             a.bottom + tol < b.top || b.bottom + tol < a.top);
  }

  function mergeRects(a, b) {
    return {
      top: Math.min(a.top, b.top), left: Math.min(a.left, b.left),
      bottom: Math.max(a.bottom, b.bottom), right: Math.max(a.right, b.right),
      width: Math.max(a.right, b.right) - Math.min(a.left, b.left),
      height: Math.max(a.bottom, b.bottom) - Math.min(a.top, b.top),
    };
  }

  function median(arr) {
    if (arr.length === 0) return 0;
    const sorted = [...arr].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  function hasDirectText(el) {
    // An iframe's fallback string isn't painted in the embedding document.
    if (el.localName === "iframe") return false;
    for (const node of el.childNodes) {
      if (node.nodeType === 3 && node.textContent.trim().length > 0) return true;
    }
    return false;
  }

  function directTextSnapshot(el) {
    return JSON.stringify(Array.from(el.childNodes).filter(node => node.nodeType === Node.TEXT_NODE)
      .map(node => node.data));
  }

  function directTextRects(el) {
    const rects = [];
    for (const node of el.childNodes) {
      if (node.nodeType !== Node.TEXT_NODE || !node.textContent.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      rects.push(...Array.from(range.getClientRects()));
      range.detach();
    }
    return rects;
  }

  // ─── Color Parsing & WCAG ─────────────────────────────────

  // CIE Lab → sRGB conversion
  function labToRgb(L, a, b) {
    // Lab → XYZ (D65 white point)
    const fy = (L + 16) / 116;
    const fx = a / 500 + fy;
    const fz = fy - b / 200;
    const delta = 6 / 29;
    const d3 = delta * delta * delta;
    const xn = 0.95047, yn = 1.0, zn = 1.08883;
    const X = xn * (fx > delta ? fx * fx * fx : 3 * delta * delta * (fx - 4 / 29));
    const Y = yn * (fy > delta ? fy * fy * fy : 3 * delta * delta * (fy - 4 / 29));
    const Z = zn * (fz > delta ? fz * fz * fz : 3 * delta * delta * (fz - 4 / 29));
    // XYZ → linear sRGB
    let rLin =  3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z;
    let gLin = -0.9692660 * X + 1.8760108 * Y + 0.0415560 * Z;
    let bLin =  0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z;
    const gamma = (x) => x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
    return {
      r: Math.round(Math.min(255, Math.max(0, gamma(rLin) * 255))),
      g: Math.round(Math.min(255, Math.max(0, gamma(gLin) * 255))),
      b: Math.round(Math.min(255, Math.max(0, gamma(bLin) * 255))),
    };
  }

  // OKLab → sRGB conversion (pure math, no DOM dependency)
  function oklabToRgb(L, a, b) {
    const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
    const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
    const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
    const l = l_ * l_ * l_;
    const m = m_ * m_ * m_;
    const s = s_ * s_ * s_;
    let rLin = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
    let gLin = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
    let bLin = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;
    // linear → sRGB gamma
    const gamma = (x) => x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
    return {
      r: Math.round(Math.min(255, Math.max(0, gamma(rLin) * 255))),
      g: Math.round(Math.min(255, Math.max(0, gamma(gLin) * 255))),
      b: Math.round(Math.min(255, Math.max(0, gamma(bLin) * 255))),
    };
  }

  function oklchToRgbColor(L, C, H) {
    const hRad = (H * Math.PI) / 180;
    return oklabToRgb(L, C * Math.cos(hRad), C * Math.sin(hRad));
  }

  const _parseColorCache = new Map();
  function parseColor(str) {
    if (!str) return null;
    let m = str.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/);
    if (m) return { r: parseFloat(m[1]), g: parseFloat(m[2]), b: parseFloat(m[3]) };
    m = str.match(/^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/);
    if (m) return { r: parseFloat(m[1]) * 255, g: parseFloat(m[2]) * 255, b: parseFloat(m[3]) * 255 };
    // oklab(L a b) or oklab(L a b / alpha)
    m = str.match(/^oklab\(\s*([\d.]+)\s+([-\d.]+)\s+([-\d.]+)/);
    if (m) return oklabToRgb(parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3]));
    // oklch(L C H) or oklch(L C H / alpha)
    m = str.match(/^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)/);
    if (m) return oklchToRgbColor(parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3]));
    // lab(L a b) or lab(L a b / alpha) — CIE Lab, L: 0-100
    m = str.match(/^lab\(\s*([\d.]+)\s+([-\d.]+)\s+([-\d.]+)/);
    if (m) return labToRgb(parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3]));
    // Fallback: resolve via canvas for hsl, hwb, lab, lch, etc.
    if (_parseColorCache.has(str)) return _parseColorCache.get(str);
    try {
      const ctx = document.createElement("canvas").getContext("2d");
      ctx.fillStyle = str;
      const hex = ctx.fillStyle;
      m = hex.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
      const result = m ? { r: parseInt(m[1], 16), g: parseInt(m[2], 16), b: parseInt(m[3], 16) } : null;
      _parseColorCache.set(str, result);
      return result;
    } catch (e) {
      return null;
    }
  }

  function colorDistance(c1, c2) {
    const dr = c1.r - c2.r, dg = c1.g - c2.g, db = c1.b - c2.b;
    return Math.sqrt(dr * dr * 2 + dg * dg * 4 + db * db * 3);
  }

  function isTransparent(str) {
    if (!str) return true;
    if (str === "transparent" || str === "rgba(0, 0, 0, 0)") return true;
    const m = str.match(/rgba\([^)]*,\s*([\d.]+)\s*\)/);
    if (m && parseFloat(m[1]) === 0) return true;
    const m2 = str.match(/\/\s*([\d.]+)\s*\)/);
    if (m2 && parseFloat(m2[1]) === 0) return true;
    return false;
  }

  function sRGBtoLinear(c) {
    c = c / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }

  function relativeLuminance(rgb) {
    return 0.2126 * sRGBtoLinear(rgb.r) + 0.7152 * sRGBtoLinear(rgb.g) + 0.0722 * sRGBtoLinear(rgb.b);
  }

  function contrastRatio(l1, l2) {
    const lighter = Math.max(l1, l2), darker = Math.min(l1, l2);
    return (lighter + 0.05) / (darker + 0.05);
  }

  function parseAlpha(str) {
    if (!str) return 1;
    let m = str.match(/rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\s*\)/);
    if (m) return parseFloat(m[1]);
    m = str.match(/\/\s*([\d.]+)\s*\)/);
    if (m) return parseFloat(m[1]);
    return 1;
  }

  function compositeOver(fg, fgAlpha, bg) {
    const a = fgAlpha;
    return {
      r: fg.r * a + bg.r * (1 - a),
      g: fg.g * a + bg.g * (1 - a),
      b: fg.b * a + bg.b * (1 - a),
    };
  }

  function getEffectiveBackgroundColor(el) {
    // Walk up the tree collecting backgrounds, then composite from bottom up
    const layers = [];
    let current = el;
    while (current) {
      const style = getComputedStyle(current);
      // An image or gradient paints above this layer's background color.
      if (style.backgroundImage !== "none") return null;
      const bg = style.backgroundColor;
      if (bg && !isTransparent(bg)) {
        const parsed = parseColor(bg);
        if (parsed) {
          const alpha = parseAlpha(bg);
          if (alpha >= 0.99) {
            // Fully opaque — no need to go further
            layers.push({ color: parsed, alpha: 1 });
            break;
          }
          layers.push({ color: parsed, alpha });
        }
      }
      current = current.parentElement;
    }

    // Start from white (page default) and composite each layer on top
    let result = { r: 255, g: 255, b: 255 };
    for (let i = layers.length - 1; i >= 0; i--) {
      result = compositeOver(layers[i].color, layers[i].alpha, result);
    }
    return result;
  }

  function getEffectiveTextColor(el, background) {
    const style = getComputedStyle(el);
    const colorValue = style.webkitTextFillColor || style.color;
    // A transparent fill can expose a clipped gradient or hide the text.
    // Only rendered pixels can establish the contrast in that case.
    if (isTransparent(colorValue)) return null;
    const color = parseColor(colorValue);
    if (!color) return null;

    let alpha = parseAlpha(colorValue);
    let current = el;
    while (current && current !== document.documentElement) {
      const opacity = parseFloat(getComputedStyle(current).opacity);
      if (Number.isFinite(opacity)) alpha *= opacity;
      current = current.parentElement;
    }

    return compositeOver(color, Math.max(0, Math.min(1, alpha)), background);
  }

  // ─── Collect Elements ─────────────────────────────────────

  function collectElements() {
    const all = document.body.querySelectorAll("*");
    const elements = [];

    for (const el of all) {
      // SVG tag names are case-sensitive. Icons and charts have separate checks.
      if (el instanceof SVGElement || IGNORED_TAGS.has(el.tagName)) continue;
      if (!isVisible(el)) continue;

      const rect = el.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) continue;

      const cs = getComputedStyle(el);
      const tag = el.tagName.toLowerCase();
      const role = el.getAttribute("role");

      elements.push({
        el, tag,
        rect: roundRect(rect),
        styles: {
          color: cs.color,
          backgroundColor: cs.backgroundColor,
          fontFamily: cs.fontFamily,
          fontSize: cs.fontSize,
          fontWeight: cs.fontWeight,
          lineHeight: cs.lineHeight,
          paddingTop: cs.paddingTop,
          paddingRight: cs.paddingRight,
          paddingBottom: cs.paddingBottom,
          paddingLeft: cs.paddingLeft,
          marginTop: cs.marginTop,
          marginRight: cs.marginRight,
          marginBottom: cs.marginBottom,
          marginLeft: cs.marginLeft,
          borderBottomWidth: cs.borderBottomWidth,
          borderTopWidth: cs.borderTopWidth,
          borderTopColor: cs.borderTopColor,
          borderTopStyle: cs.borderTopStyle,
          borderRadius: cs.borderRadius,
          boxShadow: cs.boxShadow,
          overflow: cs.overflow,
          overflowX: cs.overflowX,
          overflowY: cs.overflowY,
          textOverflow: cs.textOverflow,
          zIndex: cs.zIndex,
          position: cs.position,
          display: cs.display,
          gap: cs.gap,
          alignItems: cs.alignItems,
          justifyContent: cs.justifyContent,
          flexDirection: cs.flexDirection,
          opacity: cs.opacity,
        },
        selector: getSelector(el),
        scrollWidth: el.scrollWidth,
        scrollHeight: el.scrollHeight,
        clientWidth: el.clientWidth,
        clientHeight: el.clientHeight,
        isInteractive: INTERACTIVE_TAGS.has(tag) ||
          INTERACTIVE_ROLES.has(role) ||
          el.hasAttribute("tabindex"),
      });
    }
    return elements;
  }

  // ─── Consistency Analysis ─────────────────────────────────

  function classifyRole(item) {
    const t = item.tag;
    const el = item.el;
    const role = el.getAttribute("role");
    if (t === "button" || role === "button" || el.type === "button" || el.type === "submit") return "button";
    if (t === "a") return "link";
    if (t === "input" || t === "textarea" || role === "textbox") return "input";
    if (t === "select" || role === "listbox" || role === "combobox") return "select";
    if (/^h[1-6]$/.test(t)) return t;
    if (t === "p" || t === "span" || t === "li" || t === "td" || t === "label") return "text";
    if (t === "img" || t === "picture" || t === "video") return "media";
    if (t === "table") return "table";
    return null;
  }

  // Normalize CSS values before comparison to reduce false positives
  function normalizeValue(prop, value, item) {
    if (!value) return value;

    // Normalize font-family: case-insensitive, trim quotes
    if (prop === "fontFamily") {
      return value.toLowerCase().replace(/['"]/g, "");
    }

    // Normalize border-radius: treat percentage circles and large px as "pill/circle" category
    if (prop === "borderRadius") {
      if (value === "50%") return "50%"; // circle
      const px = parseFloat(value);
      if (px >= 999) return "pill"; // 9999px, 100px for pill shapes → same bucket
      return value;
    }

    // Skip border color/width when border-style is none — invisible borders aren't inconsistent
    if ((prop === "borderTopColor" || prop === "borderTopWidth") &&
        item && item.styles.borderTopStyle === "none") {
      return "__no-border__";
    }

    return value;
  }

  // Classify button sub-type to allow intentional variants
  function classifyButtonVariant(item) {
    const bg = item.styles.backgroundColor;
    const hasText = item.el.textContent.trim() || item.el.value;

    if (isTransparent(bg) && !hasText) return "icon-button";
    if (isTransparent(bg)) return "ghost-button";
    return "filled-button";
  }

  // Classify link sub-type by context
  function classifyLinkContext(item) {
    const context = page.context(item.el, ["navigation", "pagination", "header", "footer"]);
    if (context === "navigation" || context === "pagination") return "nav-link";
    return (context || "body") + "-link";
  }

  // Classify heading sub-type by landmark context
  function classifyHeadingContext(item) {
    const tag = item.tag; // h1, h2, etc.
    const context = page.context(item.el, ["navigation", "sidebar", "header", "footer"]);
    if (!context) return tag;
    return (context === "navigation" ? "nav" : context) + "-" + tag;
  }

  // Figures often use adjacent spans for a qualifier, value and caption.
  // Match corresponding parts across figures instead of comparing their type.
  function figurePart(el) {
    return el.localName === "span" && el.parentElement?.localName === "figure" ? el.classList[0] || "" : "";
  }

  // Lists and tables often omit the outermost gutter. Require an ordered,
  // non-overlapping run with exactly one flush edge and a uniform inset inside.
  function isEdgeSpacing(nodes, rects, property, values) {
    if (nodes.length < 3 || !property.startsWith("padding")) return false;
    const horizontal = property === "paddingLeft" || property === "paddingRight";
    if (property !== "paddingTop" && !nodes.every(node => node.matches("li, td, th, nav a, footer a"))) return false;
    const [start, end] = horizontal ? ["left", "right"] : ["top", "bottom"];
    const reversed = rects[0][start] > rects.at(-1)[start];
    if (!rects.every((rect, i) => !i || (reversed
      ? rect[end] <= rects[i - 1][start]
      : rect[start] >= rects[i - 1][end]))) return false;
    const leading = property === "paddingLeft" || property === "paddingTop";
    const edge = leading !== reversed ? 0 : values.length - 1;
    if (values[edge] === 0 && values.every((value, i) => i === edge || value === values[1])) return true;

    // A row selector can sit after a drag handle. Its inner gutter often
    // belongs to the next cell. Require the same checkbox-only slot in three
    // body rows, even when comparing a subset of cells in the heading.
    const flush = values.indexOf(0);
    if (!horizontal || flush < 0 || !nodes[flush].matches("td, th")) return false;
    const cell = nodes[flush], row = cell.parentElement;
    const inset = values[flush === 0 ? 1 : 0];
    if (!inset || !nodes.every((node, i) => node.parentElement === row && (i === flush || values[i] === inset))) return false;
    const body = row.parentElement.localName === "thead" ? row.closest("table")?.tBodies[0] : row.parentElement;
    if (body?.localName !== "tbody" || body.rows.length < 3) return false;
    function selectorCell(candidate) {
      if (candidate?.colSpan !== 1 || candidate.rowSpan !== 1 || candidate.textContent.trim()) return false;
      const box = candidate.querySelector('input[type="checkbox"], [role="checkbox"]');
      return box && box.closest("td, th") === candidate && isVisible(box) && getComputedStyle(candidate)[property] === "0px";
    }
    return selectorCell(cell) && [0, 1, 2].every(i => selectorCell(body.rows[i].cells[cell.cellIndex]));
  }

  // Keep the page-wide inventory for consumers. Only assert consistency among
  // siblings or corresponding children of repeated wrappers (e.g. list links).
  function stylePeers(items) {
    const byParent = Map.groupBy(items, item => item.el.parentElement);
    const wrappers = new Map();
    const peers = [];
    for (const [parent, children] of byParent) {
      if (children.length > 1) {
        peers.push({ parent, children });
      } else if (parent.parentElement) {
        const outer = parent.parentElement;
        if (!wrappers.has(outer)) wrappers.set(outer, new Map());
        const groups = wrappers.get(outer);
        const key = JSON.stringify([parent.localName, parent.classList[0], parent.getAttribute("role")]);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(children[0]);
      }
    }
    for (const [parent, groups] of wrappers) {
      for (const children of groups.values()) {
        if (children.length > 1) peers.push({ parent, children });
      }
    }
    return peers;
  }

  function analyzeConsistency(elements) {
    const groups = {};
    for (const item of elements) {
      const role = classifyRole(item);
      if (!role) continue;

      // Sub-group buttons, links, and headings by variant/context
      let key = role;
      if (role === "button") key = classifyButtonVariant(item);
      else if (role === "link") key = classifyLinkContext(item);
      else if (/^h[1-6]$/.test(role)) key = classifyHeadingContext(item);

      if (!groups[key]) groups[key] = [];
      groups[key].push(item);
    }

    const report = {};
    const peers = [];
    const propsToCheck = [
      "color", "backgroundColor", "fontFamily", "fontSize", "fontWeight",
      "paddingTop", "paddingRight", "paddingBottom", "paddingLeft",
      "borderRadius", "borderTopWidth", "borderTopColor", "borderTopStyle", "boxShadow",
    ];

    function summarize(items) {
      const properties = {};

      for (const prop of propsToCheck) {
        const counts = {};
        for (const item of items) {
          const val = normalizeValue(prop, item.styles[prop], item);
          counts[val] = (counts[val] || 0) + 1;
        }

        // Remove the synthetic no-border bucket from display
        delete counts["__no-border__"];

        const variants = Object.entries(counts)
          .sort((a, b) => b[1] - a[1])
          .map(([value, count]) => ({ value, count }));

        if (variants.length === 0) {
          properties[prop] = { variants: [], dominant: "", totalElements: items.length, isConsistent: true };
        } else {
          properties[prop] = {
            variants,
            dominant: variants[0].value,
            totalElements: items.length,
            isConsistent: variants.length <= 1,
          };
        }
      }

      const inconsistentCount = Object.values(properties).filter((p) => !p.isConsistent).length;
      return {
        elementCount: items.length,
        properties,
        inconsistentCount,
        severity: inconsistentCount === 0 ? "ok" : inconsistentCount <= 3 ? "warn" : "error",
      };
    }
    for (const [role, items] of Object.entries(groups)) {
      if (items.length < 2) continue;
      report[role] = summarize(items);
      // Replaced elements inherit typography even though they render no text.
      if (report[role].inconsistentCount === 0 || role === "media") continue;
      const candidates = items.filter(item => !item.el.closest("pre, code"));
      const byKind = Map.groupBy(candidates, item => {
        if (role === "input") return item.el.type;
        if (role === "text") return item.tag + ":" + figurePart(item.el);
        if (role.endsWith("-link") || role.endsWith("-button")) {
          return item.el.textContent.trim() || item.el.value ? "label" : "icon";
        }
        return role;
      });
      for (const kind of byKind.values()) {
        for (const { parent, children } of stylePeers(kind)) {
          // A single headline can be painted in stacked layers for a blend effect.
          if (/^h[1-6]$/.test(children[0].tag) && children.every(item =>
            item.el.textContent.trim() === children[0].el.textContent.trim() &&
            Math.abs(item.rect.top - children[0].rect.top) < 2 &&
            Math.abs(item.rect.left - children[0].rect.left) < 2
          )) continue;
          const group = children.length === items.length ? report[role] : summarize(children);
          if (group.inconsistentCount) peers.push({ role, group, parent, children });
        }
      }
    }
    return { report, peers };
  }

  // ─── Visual Unit Detection (Union-Find) ───────────────────

  class UnionFind {
    constructor(n) {
      this.parent = Array.from({ length: n }, (_, i) => i);
      this.rank = new Array(n).fill(0);
    }
    find(x) {
      if (this.parent[x] !== x) this.parent[x] = this.find(this.parent[x]);
      return this.parent[x];
    }
    union(a, b) {
      const ra = this.find(a), rb = this.find(b);
      if (ra === rb) return;
      if (this.rank[ra] < this.rank[rb]) this.parent[ra] = rb;
      else if (this.rank[ra] > this.rank[rb]) this.parent[rb] = ra;
      else { this.parent[rb] = ra; this.rank[ra]++; }
    }
  }

  function isAncestor(a, b) {
    let node = b.parentElement;
    while (node) {
      if (node === a) return true;
      node = node.parentElement;
    }
    return false;
  }

  function rectContains(outer, inner) {
    return inner.left >= outer.left - 2 && inner.right <= outer.right + 2 &&
           inner.top >= outer.top - 2 && inner.bottom <= outer.bottom + 2;
  }

  function rectArea(r) { return r.width * r.height; }

  // ─── Component Classification ─────────────────────────────

  const componentRoles = new Map(Object.entries({
    main: "main-content", banner: "header", contentinfo: "footer", complementary: "section",
    region: "section", navigation: "navigation", dialog: "dialog", alertdialog: "dialog",
    menu: "menu", menubar: "menu", menuitem: "menu-item", toolbar: "toolbar", tablist: "tab-bar",
    tab: "tab", tabpanel: "tab-panel", form: "form", search: "search", heading: "heading",
    article: "article", list: "list", table: "table", grid: "data-grid", treegrid: "data-grid",
    textbox: "text-input", searchbox: "search-input", combobox: "dropdown", listbox: "dropdown",
    switch: "toggle", checkbox: "checkbox", radio: "radio", radiogroup: "radio-group",
    spinbutton: "number-input", slider: "slider", button: "button", link: "link", progressbar: "progress-bar", img: "media",
    alert: "alert", status: "status", tree: "tree", group: "group", separator: "separator",
  }));
  const componentTags = new Map(Object.entries({
    header: "header", footer: "footer", aside: "section", nav: "navigation", main: "main-content",
    section: "section", article: "article", form: "form", search: "search", dialog: "dialog",
    table: "table", ul: "list", ol: "list", button: "button", label: "label", select: "dropdown",
    textarea: "text-input", progress: "progress-bar", fieldset: "group", legend: "heading",
    details: "disclosure", summary: "disclosure-button", img: "media", video: "media",
  }));
  const inputTypes = new Map(Object.entries({
    button: "button", submit: "button", reset: "button", image: "button", range: "slider",
    checkbox: "checkbox", radio: "radio", search: "search-input", file: "file-input",
    date: "date-input", number: "number-input", color: "color-input",
  }));
  const regionTypes = new Set(["sidebar", "main-content", "header", "footer", "section", "article",
    "navigation", "panel", "card", "dialog", "form", "tab-panel", "panel-header", "group"]);
  const editable = 'input, textarea, select, [contenteditable]:not([contenteditable=false]), [role=textbox], [role=searchbox]';

  function componentText(el) {
    // Read visible labels only. A wrapping label can contain a field, including
    // a textarea whose initial value would also be exposed by textContent.
    if (!el || IGNORED_TAGS.has(el.tagName) || el.closest(editable + ',[inert],[aria-hidden=true]')) return "";
    if (!el.querySelector(editable + ',[inert],[aria-hidden=true]')) return el.innerText || "";
    return Array.from(el.childNodes, node => node.nodeType === Node.TEXT_NODE ? node.data :
      node.nodeType === Node.ELEMENT_NODE && isVisible(node) ? componentText(node) : "").join(" ");
  }

  function panelSurface(item, type) {
    // Find elements that look like panels/cards: have visible background or border,
    // reasonable size, and are containers (not inline text)
    const { el, tag, rect, styles: s } = item;
    if (type && !["section", "article", "group", "tab-panel", "form"].includes(type)) return null;
    // Skip inline text elements
    if (!type && !["div", "figure", "li", "details"].includes(tag)) return null;
    // Skip table elements — thead/th/td with backgrounds are standard table styling, not panels
    if (el.closest("table") && !type && tag !== "div") return null;
    if (rect.width < 40 || rect.height < 30) return null;
    const border = parseFloat(s.borderTopWidth) > 0 && s.borderTopStyle !== "none";
    const shadow = s.boxShadow && s.boxShadow !== "none";
    const background = !isTransparent(s.backgroundColor);
    // Also include elements with background that contain other elements (cards, panels)
    // Skip image/media placeholder elements — they have background color but no text content
    // These are common in product cards, hero sections, etc.
    if (!border && !shadow && !(background && (el.childElementCount || hasDirectText(el)))) return null;
    return { border, shadow, background };
  }

  function classifyComponent(item, parent, referenced, items) {
    const { el, tag, rect, styles } = item;
    const role = el.getAttribute("role")?.trim().split(/\s+/)[0];
    const hint = [el.className, el.id, el.getAttribute("data-variant")].join(" ")
      .replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().replace(/[^a-z0-9]+/g, " ");
    const evidence = [];
    let confidence = "high";
    // These are candidate roles. The rendered layout decides region boundaries.
    let type = componentRoles.get(role);
    if (type) evidence.push("role=" + role);
    else if (role !== "presentation" && role !== "none") {
      type = componentTags.get(tag);
      if (tag === "input") type = inputTypes.get(el.type) || "text-input";
      if (tag === "a" && el.hasAttribute("href")) type = "link";
      if (/^h[1-6]$/.test(tag)) type = "heading";
      if (el.hasAttribute("contenteditable") && el.isContentEditable) type = "text-input";
      if (type) evidence.push(tag === "input" ? "input[type=" + el.type + "]" : "<" + tag + ">");
    }

    const named = el.getAttribute("aria-label") || "";
    const children = !type && el.childElementCount ?
      Array.from(el.children, child => items.get(child)).filter(Boolean) : [];
    const inPanel = ["section", "article", "card", "panel", "dialog", "tab-panel"].includes(parent.type);
    if ((tag === "aside" || role === "complementary") && rect.width >= innerWidth * 0.8 &&
        rect.top < 12 && rect.height < innerHeight * 0.25) {
      type = "top-bar";
      confidence = "medium";
      evidence.push("wide strip across the top");
    }
    if (type === "header" && inPanel && !role) {
      type = "panel-header";
      evidence.push("header within " + parent.type);
    }
    if ((type === "navigation" || !type) &&
        (/\b(pagination|pager)\b/.test(hint) || /\b(pagination|paginering|sidnavigering)\b/i.test(named)) &&
        (type === "navigation" || children.some(child => child.el.matches("a[href], button")))) {
      type = "pagination";
      confidence = "medium";
      evidence.push("pagination label or class");
    }

    // Small/focused groups — classify by content
    // Restrict inference to immediate children so a wrapper containing an
    // entire app cannot inherit the role of one of its descendants.
    if (!type && tag === "div" && children.length) {
      const row = rect.height <= 112 && rect.width >= 2 * rect.height;
      const namedTools = /\b(toolbar|actionbar|action bar)\b/.test(hint);
      if ((row || namedTools) && children.length <= 40) {
        const actions = children.filter(child => child.el.matches("button, [role=button], input, select, [role=combobox]"));
        if (actions.length >= 1 && namedTools) {
          type = "toolbar";
          evidence.push("toolbar class and controls");
        } else if (actions.length >= 2 && actions.length === children.length && /flex|grid/.test(styles.display) &&
                   Math.max(...actions.map(a => a.rect.top)) < Math.min(...actions.map(a => a.rect.bottom))) {
          const fields = actions.filter(child => child.el.matches("input, select, [role=combobox]"));
          type = !fields.length ? "button-group" :
            fields.length === actions.length || actions.length === 2 ? "input-group" : "toolbar";
          evidence.push("row of controls");
        }
      }
      if (type) confidence = "medium";
    }

    // A component boundary needs a visual or semantic boundary
    const surface = panelSurface(item, type);
    // A compact inline editor can post a single cell independently. Keep
    // the field itself and any explicitly referenced form, without drawing
    // a separate form around each editable value in a table.
    if (type === "form" && !surface && !referenced && !named && !el.hasAttribute("aria-labelledby") &&
        rect.height <= 64 && el.closest("td, th, [role=cell], [role=gridcell]")) {
      const parts = Array.from(el.querySelectorAll(editable + ",label,button,[role=button]"))
        .map(part => items.get(part)).filter(Boolean);
      const field = parts.length === 1 && parts[0].el.matches(editable) && parts[0];
      if (field && rect.width - field.rect.width <= 16 && rect.height - field.rect.height <= 12 &&
          rectContains(rect, field.rect)) return null;
    }
    let visualType = type;
    if (surface) {
      evidence.push(...Object.keys(surface).filter(key => surface[key]));
      const illustrated = tag === "article" && Array.from(el.querySelectorAll("img")).some(img => items.has(img));
      // Component libraries use the same wrapper for tables, plots and
      // cards. Repetition and content determine which panels read as cards.
      visualType = illustrated ? "card" : "panel";
    }
    if (!type && ["div", "figure", "li"].includes(tag)) {
      // For large groups, use spatial/semantic heuristics instead of generic "container"
      // Check semantic tags — but only if the semantic element is the dominant member
      // (covers >60% of the group's area), not just a small child
      // An unmarked layout wrapper around a landmark should stay transparent.
      const only = children.length === 1 && children[0];
      if (only && !surface && !referenced && !/\b(sidebar|panel|card)\b/.test(hint) && (componentTags.has(only.tag) ||
          componentRoles.has(only.el.getAttribute("role"))) &&
          rectArea(only.rect) > rectArea(rect) * 0.6) return null;
      // Spatial heuristics based on position and aspect ratio
      const layout = classifyByLayout(rect, children);
      if (!surface && el.matches(".panel, .card") && children.length >= 2 &&
          children.some(child => child.el.matches("header, h1, h2, h3, h4, h5, h6, [role=heading]"))) {
        type = visualType = el.classList.contains("card") ? "card" : "panel";
        confidence = "medium";
        evidence.push(type + " class and heading");
      } else if (surface && (visualType === "card" || /\bpanel\b/.test(hint))) {
        type = visualType;
        confidence = "medium";
        evidence.push(type + " styling");
      } else if (layout && (surface || children.length >= 2 || (children.length && /\b(content|main)\b/.test(hint))) &&
                 parent.type === "page") {
        type = layout;
        visualType = type;
        confidence = "low";
        evidence.push("viewport position and proportions");
      } else if (surface) {
        type = visualType;
        confidence = "medium";
      }
    }
    if (!type && referenced) {
      type = referenced;
      evidence.push("referenced by another element");
    }
    if (!type) return null;

    let purpose = type;
    if (type === "button" && /\b(user|account|profile) menu\b/.test(hint) &&
        ["true", "menu"].includes(el.getAttribute("aria-haspopup"))) {
      purpose = "user-menu";
      evidence.push("account menu trigger");
    } else if (type === "button") {
      const primary = /\bprimary\b/.test(hint) && !isTransparent(styles.backgroundColor) &&
        !el.matches(":disabled") && !el.closest("[aria-disabled=true]");
      purpose = primary ? "primary-action" : el.type === "submit" && el.form ? "submit" : "action";
      if (primary) evidence.push("primary class or variant with fill");
    } else if (type === "search-input" || type === "search") purpose = "search";
    else if (["link", "media"].includes(type) && /\blogo\b/.test(hint)) {
      purpose = "logo";
      evidence.push("logo class or id");
    } else if (type === "navigation" && parent.type === "header") purpose = "global-navigation";
    else if (type === "link" || type === "navigation") purpose = "navigation";
    else if (/input$/.test(type)) purpose = "entry";
    else if (["dropdown", "radio", "checkbox", "toggle", "slider"].includes(type)) purpose = "selection";
    else if (type === "heading") purpose = "title";
    else if (type === "toolbar" || type === "button-group") purpose = "actions";
    else if (type === "form") purpose = "data-entry";
    else if (type === "table" || type === "data-grid") purpose = "data";
    return { type, visualType: visualType || type, purpose, confidence, evidence,
      ...(surface && ["panel", "card"].includes(visualType) ? { surface } : {}) };
  }

  function classifyByLayout(rect, children) {
    const widthRatio = rect.width / innerWidth;
    const atTop = Math.abs(rect.top) < 10;
    const atBottom = Math.abs(rect.bottom - innerHeight) < 10;
    const spansFullWidth = widthRatio > 0.85;
    // Top navbar / header bar: wide, short, pinned to top
    if (atTop && spansFullWidth && rect.height < 80) return "top-bar";
    if (atTop && spansFullWidth && rect.height < 200) return "header";
    // Footer: wide, short, pinned to bottom
    if (atBottom && spansFullWidth && rect.height < 200) return "footer";
    // Toolbar: wide, short, but not at very top (below header)
    if (spansFullWidth && rect.height < 60 && rect.top > 40 &&
        children.some(child => child.el.matches("button, [role=button]"))) return "toolbar";
    // Card: medium-sized bordered element, clearly contained
    // Panel: single-column vertical layout, reasonably tall
    // These surfaces are classified separately from their semantic role.
    return null;
  }

  function detectPaintedRails(source, width, height) {
    const { pixels, canvas: { width: w, height: h } } = source;
    const scale = w / width, inset = Math.max(1, Math.round(5 * scale));
    const step = Math.max(1, Math.floor(h / 120));
    function difference(i, j) {
      return Math.max(Math.abs(pixels[i] - pixels[j]), Math.abs(pixels[i + 1] - pixels[j + 1]),
        Math.abs(pixels[i + 2] - pixels[j + 2]));
    }

    function scan(right) {
      // Scan inward from either edge. A thin divider counts at its far edge,
      // where the pixels settle back to a surface color.
      const stride = right ? -4 : 4;
      const origin = right ? 4 * (w - 1) : 0;
      function boundary(x, y) {
        const row = origin + y * w * 4;
        const i = row + x * stride;
        if (difference(i, i - stride) < 7 || difference(i, i + inset * stride) > 4) return false;
        // The outer surface must extend to the viewport edge and through
        // most of the strip. A card inset into a gutter is insufficient.
        const outer = i - inset * stride;
        if (difference(outer, row + inset * stride) > 4) return false;
        let matches = 0;
        for (let k = 1; k <= 3; k++) {
          if (difference(outer, row + Math.round(x * k / 4) * stride) <= 4) matches++;
        }
        return matches >= 2;
      }

      let best;
      const end = Math.floor(Math.min(w * 0.39, 460 * scale));
      for (let x = Math.ceil(48 * scale); x <= end; x++) {
        let top = h, hits = 0, central = 0;
        for (let y = h - 1; y >= 0; y -= step) {
          if (!boundary(x, y)) {
            if (top - y > (hits ? h * 0.055 : 2 * step)) break;
            continue;
          }
          top = y;
          hits++;
          const i = origin + y * w * 4;
          if (difference(i + x * stride, i + Math.floor(w * 0.46) * stride) <= 4) central++;
        }
        // Reject short or broken seams, and inset panels whose inner
        // surface never continues into the middle of the viewport.
        if (hits * step < h * 0.67 || hits * step < (h - top) * 0.86 || central < hits * 0.25) continue;
        if (best && x - best.x > 2 * inset) return null;
        if (!best || hits >= best.hits) best = { x, top, hits };
      }
      if (!best) return null;
      let y = best.top;
      while (y > 0 && boundary(best.x, y - 1)) y--;
      const size = Math.round(best.x / scale), top = Math.round(y * height / h);
      return { left: right ? width - size : 0, top, right: right ? width : size,
        bottom: height, width: size, height: height - top };
    }
    const left = scan(false), right = scan(true);
    // Matching, completely blank strips are also how a centered sheet
    // paints its margins. Keep visible dividers or asymmetric surfaces.
    if (left && right && Math.abs(left.width - right.width) <= 1 && left.top === right.top) {
      const depth = Math.floor(Math.min(left.width, right.width) * scale);
      for (let y = h - 1; y >= left.top * h / height; y -= step) {
        const row = y * w * 4;
        for (let x = depth - 1; x >= 0; x -= inset) {
          if (difference(row, row + x * 4) > 4 || difference(row, row + (w - x - 1) * 4) > 4) return [left, right];
        }
      }
      return [];
    }
    return [left, right].filter(Boolean);
  }

  // Sample the text-free capture on a bounded grid. Connected areas of
  // similar color reveal panels painted by pseudo-elements or several layers.
  function paintedPanels({ canvas, pixels }, width, height, normal) {
    const step = Math.max(4, Math.ceil(Math.sqrt(width * height / 100000)));
    const cols = Math.floor(width / step), rows = Math.floor(height / step);
    const seen = new Uint8Array(cols * rows), queue = new Int32Array(seen.length);
    const boxes = [];
    function offset(i) {
      const x = Math.floor((i % cols + 0.5) * step * canvas.width / width);
      const y = Math.floor((Math.floor(i / cols) + 0.5) * step * canvas.height / height);
      return (y * canvas.width + x) * 4;
    }
    for (let seed = 0; seed < seen.length; seed++) {
      if (seen[seed]) continue;
      const color = offset(seed);
      let end = 0, left = width, top = height, right = 0, bottom = 0;
      function add(i) {
        if (seen[i]) return;
        const p = offset(i);
        for (let c = 0; c < 3; c++) if (Math.abs(pixels[color + c] - pixels[p + c]) > 4) return;
        seen[i] = 1;
        queue[end++] = i;
      }
      add(seed);
      for (let j = 0; j < end; j++) {
        const i = queue[j], x = i % cols, y = Math.floor(i / cols);
        left = Math.min(left, x * step);
        top = Math.min(top, y * step);
        right = Math.max(right, (x + 1) * step);
        bottom = Math.max(bottom, (y + 1) * step);
        if (x > 0) add(i - 1);
        if (x + 1 < cols) add(i + 1);
        if (y > 0) add(i - cols);
        if (y + 1 < rows) add(i + cols);
      }
      const w = right - left, h = bottom - top;
      if (w < 120 || h < 76 || !left || !top || right >= width - step || bottom >= height - step) continue;
      if (end * step * step < 0.72 * w * h) continue;
      // A late consent popup can cover a different part of the screen
      // between the two captures. Confirm the fill in the original view.
      if (normal && normal.canvas.width === canvas.width && normal.canvas.height === canvas.height) {
        let matched = 0, sampled = 0;
        for (let j = 0; j < end; j += Math.ceil(end / 100)) {
          const p = offset(queue[j]);
          sampled++;
          if (Math.abs(normal.pixels[p] - pixels[p]) <= 4 && Math.abs(normal.pixels[p+1] - pixels[p+1]) <= 4 &&
              Math.abs(normal.pixels[p+2] - pixels[p+2]) <= 4) matched++;
        }
        if (matched < sampled * 0.6) continue;
      }
      boxes.push({ left, top, right, bottom, width: w, height: h });
    }
    return boxes;
  }

  // Look for a continuous vertical surface beside the content. The paint,
  // the scrolling layer and the controls can all be unrelated elements.
  function visualColumns(items, paintedRails) {
    // On mobile an overflowing demo or table can inflate innerWidth to
    // several screens. Only the current screen has a visible left/right edge.
    const w = document.documentElement.clientWidth || innerWidth;
    const h = document.documentElement.clientHeight || innerHeight;
    const boxes = items.filter(({ styles, el, rect: r }) =>
      styles && /^(block|grid|flex|flow-root)$/.test(styles.display) &&
      !el.matches("button,input,textarea,select,a,img,video,canvas,iframe,pre,table,[role=button]") &&
      r.right > 0 && r.left < w && r.bottom > 0 && r.width >= 44 && r.height >= 20);
    // Buttons on a bottom sheet should not turn a photograph behind it
    // into a column of controls. Keep the sheet's own grouping intact.
    const sheets = boxes.filter(({ el, styles, rect: r }) => styles.position === "fixed" &&
      r.width >= w * 0.8 && r.top > h * 0.2 && r.bottom >= h - 4 &&
      // A fixed footer behind the article should not hide the visible text.
      [0.25, 0.5, 0.75].some(x => el.contains(document.elementFromPoint(x * w, (r.top + h) / 2))));
    const foreground = items.filter(i => (i.isInteractive || i.el.matches('nav,h1,h2,h3,[role=navigation]') ||
      (i.styles && hasDirectText(i.el))) && !sheets.some(s => rectContains(s.rect, i.rect)));
    const mainBoxes = boxes.filter(i => i.el.matches('main,[role=main]'));
    const tall = r => Math.min(r.bottom, h) - Math.max(r.top, 0) >= h * 0.6;
    const atSide = r => r.width < Math.min(500, w * 0.42) && r.left >= -4 && r.right <= w + 4 &&
      Math.min(r.left, w - r.right) < w * 0.22 && r.top < h && r.bottom > 0;
    const sides = boxes.filter(i => atSide(i.rect) && !mainBoxes.includes(i) &&
      (i.el.childElementCount || !isTransparent(i.styles.backgroundColor)));
    const bands = [];
    // Reassemble flush pieces first. A gap, a divider, rounded corners or a
    // shadow separates cards even when they share the same fill.
    for (const item of sides.sort((a, b) => a.rect.top - b.rect.top)) {
      const { styles: s, rect } = item;
      const fill = !isTransparent(s.backgroundColor) && s.boxShadow === "none" &&
        !parseFloat(s.borderRadius) && s.backgroundColor;
      const above = fill && !parseFloat(s.borderTopWidth) && bands.find(b =>
        b.fill === fill && b.rect.bottom === rect.top && b.rect.left === rect.left &&
        b.rect.right === rect.right && !parseFloat(b.parts.at(-1).styles.borderBottomWidth));
      if (above) {
        above.parts.push(item);
        above.rect = mergeRects(above.rect, rect);
      } else bands.push({ rect, fill, parts: [item] });
    }

    const regions = [];
    const inColumn = (r, box) => r.left >= box.left - 2 && r.right <= box.right + 2 &&
      r.bottom > box.top && r.top < box.bottom;
    function propose(rect, parts, pixels) {
      if (!atSide(rect) || rect.height <= rect.width) return;
      // On a map, a docked search pane can end halfway down the canvas.
      const docked = !tall(rect) && rect.height >= h * 0.45 && rect.top < h * 0.15 &&
        Math.min(rect.left, w - rect.right) <= 2 && parts.some(i => !isTransparent(i.styles.backgroundColor)) &&
        foreground.some(i => inColumn(i.rect, rect) && i.tag === "input" && i.rect.width > rect.width * 0.55 &&
          i.rect.top >= rect.top && i.rect.top - rect.top < 48);
      // Stacked controls can identify a tool or resource rail even when
      // a masthead and bottom bar leave it less than 60% of the viewport.
      const outline = parts.some(i => i.styles.position === "sticky") && rect.height >= h * 0.33;
      if (!tall(rect) && !docked && !outline &&
          (rect.height < h * 0.48 || Math.min(rect.left, w - rect.right) > w * 0.08)) return;
      const left = rect.left < w - rect.right;
      const beside = r => left ? r.left >= rect.right - 4 : r.right <= rect.left + 4;
      const inside = foreground.filter(i => inColumn(i.rect, rect));
      if (!inside.length || !foreground.some(i => beside(i.rect) && i.rect.left < w && i.rect.right > 0 &&
          i.rect.bottom > rect.top && i.rect.top < rect.bottom)) return;
      const rows = inside.filter(i => i.isInteractive && i.rect.top >= rect.top && i.rect.bottom <= rect.bottom &&
        i.rect.width >= rect.width * 0.72 && i.rect.height <= 64);
      const stacked = rows.length >= 4 && Math.max(...rows.map(i => i.rect.top)) -
        Math.min(...rows.map(i => i.rect.top)) >= 120;
      // A settings rail can have many small switches instead of wide links.
      const fixed = parts.some(i => i.styles.position === "fixed" && !isTransparent(i.styles.backgroundColor));
      const controls = inside.filter(i => i.isInteractive);
      const settings = fixed && tall(rect) && Math.min(rect.left, w - rect.right) <= 24 &&
        controls.length >= 4 && Math.max(...controls.map(i => i.rect.top)) -
          Math.min(...controls.map(i => i.rect.top)) >= 120;
      if (!tall(rect) && !docked && !stacked) return;
      // An outline with one link and a large empty area below it does
      // not occupy a whole column unless the surface itself is distinct.
      if (rect.top > h * 0.1 && !pixels && !stacked && !docked && parts.every(i => isTransparent(i.styles.backgroundColor) &&
          i.styles.boxShadow === "none" && !parseFloat(i.styles.borderTopWidth))) {
        const content = inside.filter(i => i.isInteractive || hasDirectText(i.el));
        if (content.length && content.filter(i => i.isInteractive).length < 2 &&
            Math.max(...content.map(i => i.rect.bottom)) - Math.min(...content.map(i => i.rect.top)) < h * 0.15) return;
      }
      // A centered page can leave a wide gutter outside the visible navigation.
      // The scrolling column and the paint up to the divider share one region.
      const existing = regions.find(b =>
        Math.min(b.rect.right, rect.right) - Math.max(b.rect.left, rect.left) >
          Math.min(b.rect.width, rect.width) * 0.82);
      if (existing) {
        existing.parts.push(...parts);
        return;
      }
      const aligned = boxes.some(i => i.rect.width >= 0.48 * w && tall(i.rect) && beside(i.rect) &&
        (left ? i.rect.left - rect.right : rect.left - i.rect.right) < 48);
      const navigation = inside.some(i => i.el.matches('nav,[role=navigation]'));
      // Separate illustrated links in a gutter often belong to individual
      // promo cards. A transparent alignment box alone is not a shared rail.
      if (!pixels && !navigation && !stacked && !settings && !docked &&
          parts.every(i => isTransparent(i.styles.backgroundColor) && i.styles.boxShadow === "none") &&
          controls.every(i => i.tag === "a")) {
        const pictures = items.filter(i => i.tag === "img" && inColumn(i.rect, rect) &&
          i.rect.width >= rect.width * 0.7 && i.rect.height >= 64);
        if (pictures.length >= 2 && Math.max(...pictures.map(i => i.rect.top)) -
            Math.min(...pictures.map(i => i.rect.bottom)) >= 24) return;
      }
      if (!pixels && !aligned && !navigation && !docked && !stacked && !settings &&
          !parts.some(i => i.el.matches('aside,[role=complementary]'))) return;
      if (!pixels && !aligned && !navigation && inside.length < 2) return;
      const evidence = [pixels ? "continuous vertical edge in rendered pixels" :
        docked ? "docked side surface with a wide entry field at its top" :
        settings ? "fixed surface with controls distributed vertically" :
        stacked ? "vertical stack of wide controls beside content" : "tall side column with adjacent content"];
      if (parts.length > 1) evidence.push("aligned surfaces with uninterrupted fill");
      regions.push({ type: "sidebar", rect, parts: [...parts], evidence, confidence: pixels ? "high" : "medium" });
    }
    for (const rect of paintedRails) propose(rect, [], true);
    // Scroll tracks often extend thousands of pixels outside their painted
    // window. Prefer the visible frame and clip overlapping horizontal bars.
    const bars = items.filter(i => i.rect.width >= 0.8 * w && i.rect.top <= 4 &&
      i.rect.bottom > 0 && i.rect.height < h * 0.25 && i.el.matches('header,nav,[role=banner],[role=navigation]'));
    const start = Math.max(0, ...bars.map(i => i.rect.bottom));
    const excess = r => Math.max(0, -r.top) + Math.max(0, r.bottom - h);
    bands.sort((a, b) => excess(a.rect) - excess(b.rect));
    for (const band of bands) {
      const { rect, parts } = band;
      // App headers often start beside the rail. Only the part of a top
      // bar spanning this column can shorten it.
      const covering = bars.filter(i => i.rect.left <= rect.left + 4 && i.rect.right >= rect.right - 4);
      const top = Math.max(0, rect.top, ...covering.map(i => i.rect.bottom)), bottom = Math.min(h, rect.bottom);
      propose({ ...rect, top, bottom, height: bottom - top }, parts, false);
    }

    // Equal-width peer columns are a grid, even with alternating backgrounds.
    if (regions.length === 2) {
      const [a, b] = regions.map(region => region.rect).sort((a, b) => a.left - b.left);
      const widths = [a.width, b.left - a.right, b.width];
      if (Math.min(...widths) >= Math.max(...widths) * 0.85) regions.length = 0;
    }

    // Prefer a distinct central column to a viewport-sized application shell.
    // The full page is not a second main region around the same content.
    // A short overlay leaves the canvas visible underneath its lower edge.
    const left = regions.find(b => tall(b.rect) && b.rect.left < w - b.rect.right)?.rect.right ?? 0;
    const right = regions.find(b => tall(b.rect) && b.rect.left >= w - b.rect.right)?.rect.left ?? w;
    const center = { left, right, top: start, bottom: h, width: right - left, height: h - start };
    const centerBox = boxes.filter(i => {
      const r = i.rect;
      if (i.el.matches("nav,form,dialog") || !tall(r) || r.left < left - 6 || r.right > right + 6) return false;
      // A centered reading column can be much narrower than the viewport.
      const centered = r.width >= w * 0.5 && r.height >= h &&
        Math.abs((r.left - left) - (right - r.right)) <= 12;
      return (centered || r.width >= center.width * 0.85) &&
        (i.el.childElementCount >= 2 || !isTransparent(i.styles.backgroundColor));
    })
      .sort((a, b) => rectArea(b.rect) - rectArea(a.rect))[0];
    const main = mainBoxes.find(i => !mainBoxes.some(other => other !== i && rectContains(i.rect, other.rect) &&
      rectArea(other.rect) < rectArea(i.rect) && other.rect.width >= i.rect.width * 0.65)) || centerBox;
    if (main || (regions.length && center.width >= w * 0.4 && foreground.some(i => inColumn(i.rect, center)))) {
      const rect = main?.rect || center;
      const marked = mainBoxes.includes(main);
      // A side column may be painted inside a much wider <main>.
      const clip = (left > 0 || right < w) && rect.width >= w * 0.5 && rect.right > left && rect.left < right;
      const x1 = clip ? Math.max(left, rect.left) : rect.left;
      const x2 = clip ? Math.min(right, rect.right) : rect.right;
      const parts = marked ? mainBoxes.filter(i => rectContains(i.rect, rect)) : main ? [main] : [];
      if (x2 > x1) regions.push({ type: "main-content",
        rect: { ...rect, left: x1, right: x2, width: x2 - x1 }, parts,
        confidence: marked ? "high" : "low",
        evidence: [marked ? "rendered main landmark" : "dominant content area", ...(clip ? ["space beside side column"] : [])] });
    }
    return regions;
  }

  function inferVisualControls(nodes, byId, itemById, merge, addGroup) {
    const wrappers = new Set(["panel", "group", "container", "button-group"]);
    const boundaries = new Set(["toolbar", "pagination", "tab-bar", "menu", "radio-group", "input-group"]);
    const parentOf = node => byId.get(node.parentId);
    const boxMatches = (a, b) => ["left", "right", "top", "bottom"].every(k => Math.abs(a[k] - b[k]) <= 10);

    // Keep an enclosing hit-area wrapper with its control when forming a row.
    function slot(member) {
      let node = member;
      while (wrappers.has(node.type) && node.childIds.length === 1) {
        const child = byId.get(node.childIds[0]);
        if (!boxMatches(member.rect, child.rect)) break;
        node = child;
      }
      const { width, height, top } = node.rect;
      if (!["link", "button"].includes(node.type) || height < 18 || height > 64 || width < 16 || width > 144) return;
      const el = itemById.get(node.id).el;
      const text = el.innerText?.trim() || "";
      const number = /^[1-9]\d{0,5}$/.test(text) ? Number(text) : null;
      const icon = el.querySelector("svg,img") || (!text && el.getAttribute("aria-label"));
      return { member, node, el, number, icon, rect: node.rect, y: top + height / 2 };
    }

    function classify(row, inNav) {
      const numbers = row.filter(c => c.number);
      if (numbers.length >= 3 && numbers.length >= row.length - 2) {
        const start = row.indexOf(numbers[0]);
        const step = numbers[1].number - numbers[0].number;
        const sequential = Math.abs(step) === 1 && start <= 1 && row.length - start - numbers.length <= 1 &&
          numbers.every((c, i) => row[start + i] === c && c.number === numbers[0].number + step * i);
        const current = numbers.some(c => c.el.closest('[aria-current="page"]'));
        const arrows = row.some(c => !c.number && (c.el.matches('[rel~="prev"],[rel~="next"]') ||
          /^(previous|prev|next|föregående|nästa|[‹›«»←→<>])$/i.test(c.node.name)));
        const joined = row.every((c, i) => !i || c.rect.left - row[i - 1].rect.right <= 2);
        if (sequential && (current || arrows || (inNav && joined && numbers.some(c => c.number === 1)))) {
          return ["pagination", "compact row of consecutive page numbers"];
        }
      }
      if (inNav || row.length < 5 || row.filter(c => c.icon).length < row.length - 1) return;
      const size = row[0].rect.height;
      if (row.every(({ node, rect }) => node.type === "button" &&
          Math.abs(rect.height - size) <= 6 && Math.abs(rect.width - rect.height) <= 10)) {
        return ["toolbar", "compact row of " + row.length + " square icon controls"];
      }
    }

    function inferRow(owner, row) {
      if (row.length < 3) return;
      const parent = parentOf(owner);
      const nav = owner.type === "navigation" ? owner :
        owner.type === "list" && parent?.type === "navigation" && parent.childIds.length === 1 ? parent : null;
      const match = classify(row, !!nav);
      if (!match) return;
      const [type, evidence] = match;
      const joined = row.length === owner.childIds.length && owner.rect.height <= row[0].rect.height + (nav ? 32 : 24);
      const target = nav || owner;
      if (joined && (nav || wrappers.has(owner.type) || owner.type === "list")) {
        const explicit = itemById.get(target.id).el.hasAttribute("role");
        if (!explicit) {
          target.type = type;
          target.confidence = "medium";
        }
        target.visualType = type;
        target.purpose = type === "toolbar" ? "actions" : "pagination";
        target.evidence.push(evidence);
        if (target !== owner && boxMatches(target.rect, owner.rect) && !itemById.get(owner.id).el.hasAttribute("role")) {
          merge(owner, target);
        }
      } else if (!nav) {
        addGroup(type, row.map(c => c.member), [evidence]);
      }
    }

    // Identify rows in screen space, independent of DOM and CSS order.
    // Split on large gaps and overlaps so separate groups cannot vote together.
    for (const owner of [...nodes]) {
      if (owner.childIds.length < 3 || boundaries.has(owner.type)) continue;
      let ancestor = parentOf(owner);
      while (ancestor && !boundaries.has(ancestor.type)) ancestor = parentOf(ancestor);
      if (ancestor) continue;
      let controls = owner.childIds.map(id => slot(byId.get(id))).filter(Boolean).sort((a, b) => a.y - b.y);
      // Edge-aligned square tools can span multiple layers on a canvas.
      // Keep them separate from a wider navigation rail with text labels.
      if (controls.length >= 5 && owner.type !== "navigation") {
        for (const right of [false, true]) {
          const strip = controls.filter(({ rect: r, el, icon }) =>
            Math.abs(right ? innerWidth - r.right : r.left) <= 16 && r.top >= 0 && r.bottom <= innerHeight &&
            Math.abs(r.width - r.height) <= 6 && (icon || !el.innerText.trim()));
          if (strip.length < 5 || !strip.every(({ rect: r }, i) => {
            const gap = i ? r.top - strip[i - 1].rect.bottom : 0;
            return Math.abs(r.left - strip[0].rect.left) <= 4 && gap >= -1 && gap <= 18;
          })) continue;
          addGroup("toolbar", strip.map(c => c.member), ["vertical strip of square controls at the viewport edge"]);
          controls = controls.filter(c => !strip.includes(c));
        }
      }
      // Repeated rows of icons can be a single picker or calendar grid.
      if (controls.length >= 10 && controls.length === owner.childIds.length &&
          controls.at(-1).y - controls[0].y > 6 && controls.every(c => c.icon)) continue;
      for (let i = 0; i < controls.length;) {
        let j = i + 1;
        while (j < controls.length && controls[j].y - controls[i].y <= 6) j++;
        const line = controls.slice(i, j).sort((a, b) => a.rect.left - b.rect.left);
        let row = [];
        for (const control of line) {
          const gap = row.length && control.rect.left - row.at(-1).rect.right;
          if (gap < -2 || gap > 18) {
            inferRow(owner, row);
            row = [];
          }
          row.push(control);
        }
        inferRow(owner, row);
        i = j;
      }
    }
  }

  // Distinguish a floating decision surface from a card in the page
  // and a notice along the bottom edge. The shade may be a separate layer.
  function inferFloatingSurfaces(nodes, items) {
    const w = innerWidth, h = innerHeight;
    const fixed = new Set();
    let shaded = false;
    for (const { el, styles, rect: r } of items.values()) {
      if (styles?.position !== "fixed") continue;
      fixed.add(el);
      if (r.left > 4 || r.top > 4 || r.right < w - 4 || r.bottom < h - 4) continue;
      const { backgroundColor, opacity } = styles;
      const translucent = !isTransparent(backgroundColor) && (Number(opacity) < 1 || backgroundColor.startsWith("rgba("));
      const blur = getComputedStyle(el).backdropFilter;
      if (translucent || (blur && blur !== "none")) shaded = true;
    }
    if (!fixed.size) return;
    for (const node of nodes) {
      if (!["panel", "dialog"].includes(node.type)) continue;
      const r = node.rect;
      if (r.width < Math.min(280, w * 0.75) || r.height < 80 || r.bottom <= 0 || r.top >= h) continue;
      const el = items.get(node.id)?.el;
      let layer = el;
      while (layer && !fixed.has(layer)) layer = layer.parentElement;
      if (!layer) continue;
      const bottom = r.width >= w * 0.94 && Math.abs(r.bottom - h) <= 24;
      if (node.type === "dialog") {
        if (bottom && !shaded && r.height <= h * 0.5 && !el.matches(":modal")) {
          node.visualType = "bottom-bar";
          node.evidence.push("shallow edge-to-edge notice over an undimmed page");
        } else if (!shaded && r.height <= h * 0.35 && Math.abs(r.bottom - h) <= 24 &&
            Math.min(r.left, w - r.right) <= 24 && !el.matches(":modal,[aria-modal=true]") &&
            !el.querySelector(editable) && el.querySelector("button,[role=button]")) {
          node.visualType = "popover";
          node.evidence.push("compact action panel in a bottom corner over an undimmed page");
        }
        continue;
      }
      const centered = Math.abs(r.left + r.right - w) < 24 && Math.abs(r.top + r.bottom - h) < 48 &&
        r.width <= w * 0.95 && r.height > h * 0.22;
      if (!(centered || (shaded && (bottom || Math.abs(r.left + r.right - w) < 24))) ||
          r.height < 140 || (r.width >= w * 0.95 && r.height >= h * 0.98)) continue;
      if (el.querySelector('dialog,[role=dialog],[role=alertdialog]') ||
          !el.querySelector("button, [role=button], input[type=submit]")) continue;
      if (!shaded && !el.querySelector("h1, h2, h3, [role=heading]")) continue;
      node.type = node.visualType = node.purpose = "dialog";
      node.confidence = "medium";
      node.evidence.push(shaded ? "floating actions over a shaded page" : "centered fixed panel with heading and actions");
      delete node.surface;
    }
  }

  function inferVisualSearch(nodes, byId, itemById) {
    const prompt = /^(?:(?:type to )?search|sök(?:ord|fält|ruta)?|ange sökord|suche|buscar|rechercher)\b/i;
    const actions = nodes.filter(n => n.type === "button" && n.rect.width <= 56 && /^(search|sök)\b/i.test(n.name));
    for (const node of nodes) {
      if (!["text-input", "dropdown", "button"].includes(node.type)) continue;
      const { width, height } = node.rect;
      if (width < 96 || height < 16 || height > 72 || width < height * 2.5) continue;
      const { el, styles } = itemById.get(node.id);
      const parent = byId.get(node.parentId);
      let reason;
      if (node.type === "button") {
        // A wide, leading prompt in a field-like surface can open a search
        // dialog. Preserve the button semantics, including keyboard behavior.
        const label = componentText(el).trim();
        const key = el.querySelector("kbd");
        const shortcut = /⌘|ctrl\b|\/$/i.test(label) || key;
        if (width < (shortcut ? Math.max(136, height * 4) : Math.max(180, height * 5)) ||
            node.purpose !== "action" || !prompt.test(label)) continue;
        const aligned = /flex|grid/.test(styles.display) ?
          ["normal", "start", "flex-start", "space-between"].includes(styles.justifyContent) :
          ["left", "start"].includes(getComputedStyle(el).textAlign);
        const framed = parent?.surface && Math.abs(parent.rect.width - width) <= 40 &&
          Math.abs(parent.rect.height - height) <= 24;
        // A growing prompt can push the shortcut to the far edge even
        // when the entire flex group is nominally centered.
        const trailingKey = key && key.getBoundingClientRect().left >= node.rect.left + width * 0.75;
        if (!(aligned || trailingKey) ||
            !(framed || parseFloat(styles.borderTopWidth) || !isTransparent(styles.backgroundColor))) continue;
        reason = "wide search prompt aligned to the start of a field";
      } else {
        // A combobox can be the query editor for search suggestions. Exclude
        // selects, listboxes and unrelated fields such as newsletter signups.
        if (!(el.localName === "textarea" || (el.localName === "input" && ["text", "search"].includes(el.type)) ||
              el.isContentEditable)) continue;
        if (el.type === "search" || el.enterKeyHint === "search" || el.inputMode === "search") {
          reason = "search input or keyboard hint";
        } else if (width >= 180 && /^(type|enter) keywords?\b/i.test(el.getAttribute("placeholder")?.trim()) &&
            nodes.some(n => ["header", "top-bar"].includes(n.visualType) && rectContains(n.rect, node.rect))) {
          reason = "keyword prompt in a wide field inside a masthead";
        } else if (parent?.type === "toolbar" && /^(filter|filtrera)\b/i.test(el.getAttribute("placeholder")?.trim())) {
          reason = "query field with a filter prompt in a row of controls";
        } else if (prompt.test(node.name) || prompt.test(el.getAttribute("placeholder")?.trim())) {
          reason = "wide editable field with a search prompt";
        } else if (parent?.type === "search" && parent.rect.height <= 72 && width >= parent.rect.width * 0.6) {
          reason = "wide editable field in a search region";
        } else if (width >= 180 && actions.some(n =>
            Math.abs(n.rect.top + n.rect.bottom - node.rect.top - node.rect.bottom) <= 10 &&
            (Math.abs(n.rect.left - node.rect.left) < 8 || Math.abs(n.rect.right - node.rect.right) < 8 ||
             Math.abs(n.rect.left - node.rect.right) < 8))) {
          reason = "compact search action aligned to a field edge";
        } else if (parent?.type === "form" && parent.childIds.length === 2 &&
            parent.rect.height <= 72 && width >= parent.rect.width * 0.75) {
          const action = byId.get(parent.childIds.find(id => id !== node.id));
          if (action?.type === "button" && action.rect.top < node.rect.bottom && action.rect.bottom > node.rect.top &&
              (/^(?:search|sök|find|query)\b/i.test(action.name) ||
               (width >= 280 && action.rect.width <= 44 && /^compute\b/i.test(action.name)))) {
            reason = "single query field beside a search or compute action";
          }
        }
        if (!reason) continue;
        node.type = "search-input";
      }
      node.visualType = "search-input";
      node.purpose = "search";
      node.confidence = "medium";
      node.evidence.push(reason);
    }
  }

  // Distinguish global navigation from a local menu or the title of a card.
  // Reuse a single visible bar even when the page itself has a painted frame.
  function inferVisualHeader(nodes, byId, create, ordered) {
    const wide = r => r.width >= innerWidth * 0.55 && r.left < innerWidth && r.right > 0;
    if (nodes.some(n => ["header", "top-bar"].includes(n.visualType) && wide(n.rect) && n.rect.top < innerHeight && n.rect.bottom > 0)) return;
    const roots = nodes.filter(n => n.parentId === "page");
    const main = roots.find(n => n.type === "main-content" && wide(n.rect));
    const action = n => n.type === "link" || n.type === "button";

    for (const node of nodes) {
      const r = node.rect;
      if (!wide(r) || r.top < -2 || r.top > innerHeight * 0.4 || r.height < 30 || r.height > innerHeight / 4) continue;
      const fixedBar = node.type === "panel" && node.layout?.position === "fixed" &&
        r.top <= 2 && r.width >= innerWidth * 0.9 && r.height <= 96;
      if (!fixedBar && !["panel-header", "navigation"].includes(node.visualType)) continue;
      const owner = byId.get(node.parentId);
      const wrapped = owner.type === "panel" && owner.parentId === "page" &&
        rectContains(owner.rect, r) && rectContains(r, owner.rect);
      if (node.type === "panel-header" && !wrapped) {
        if (r.top > 24 || owner.type !== "panel" || owner.rect.height < innerHeight * 0.85 ||
            !nodes.some(n => n.parentId === node.id && n.type === "navigation")) continue;
        node.type = node.visualType = node.purpose = "header";
        node.evidence.push("wide masthead with navigation at the top of a page-sized surface");
        return;
      }
      const shell = owner === main && main.confidence === "low" && r.top <= 2 && r.width >= innerWidth * 0.9;
      if (node.parentId !== "page" && !wrapped && !shell && !fixedBar) continue;
      // Advertising or a notice can push the first navigation row down.
      if (r.top > 24) {
        if (!main || main.rect.top < r.bottom - 2 || main.rect.top - r.bottom > 48) continue;
        const notice = roots.some(n => n.type === "alert" && Math.abs(n.rect.bottom - r.top) <= 2);
        if (!notice && nodes.some(n => n.type === "heading" && n.rect.top < r.top)) continue;
      }
      const controls = nodes.filter(n => {
        if (!action(n) || n.rect.top >= r.bottom || n.rect.bottom <= r.top ||
            n.rect.left < r.left - 2 || n.rect.right > r.right + 2) return false;
        for (let p = byId.get(n.parentId); p; p = byId.get(p.parentId)) if (p === node) return true;
        return false;
      });
      const brandRow = r.top <= 2 && r.width >= innerWidth * 0.9 && r.height <= 96 &&
        controls.some(n => n.type === "link" && n.rect.left < innerWidth * 0.15) &&
        ordered.some(i => i.rect.left > innerWidth * 0.75 && rectContains(r, i.rect) && hasDirectText(i.el));
      if (!brandRow && (controls.length < 3 || !controls.some(n => n.type === "link") ||
          controls.map(n => n.rect).reduce(mergeRects).width < r.width * 0.55)) continue;
      node.visualType = "header";
      if (fixedBar || node.type === "panel-header") {
        node.type = node.purpose = "header";
        delete node.surface;
      } else node.purpose = "global-navigation";
      node.evidence.push("broad leading navigation row with distributed controls");
      return;
    }

    // Loose utility controls above a separate main area can form one strip.
    if (!main || main.rect.top < 32 || main.rect.top > Math.min(200, innerHeight / 4)) return;
    const row = roots.filter(n => n.rect.top >= 0 && n.rect.bottom <= main.rect.top + 2);
    if (!row.every(n => ["link", "button", "search", "list", "media"].includes(n.type)) ||
        row.filter(action).length < 3 || !row.some(n => n.type === "link")) return;
    const bounds = row.map(n => n.rect).reduce(mergeRects);
    const compact = main.rect.top <= 72 && bounds.right >= innerWidth * 0.9 && row.some(n => n.type === "button");
    if (bounds.top > 24 || (!wide(bounds) && !compact)) return;
    const rect = { left: 0, top: 0, right: innerWidth, bottom: main.rect.top, width: innerWidth, height: main.rect.top };
    const bar = create("top-bar", rect, ["leading links and controls above a distinct main area"]);
    nodes.push(bar);
    for (const child of row) child.parentId = bar.id;
  }

  // Match a row of filters or view selectors and actions to the two edges
  // of a table. Keep the existing subgroups and their explicit relationships.
  function inferTableToolbars(nodes, byId, create, items) {
    const children = Map.groupBy(nodes, n => n.parentId);
    const frame = new Set(["panel", "group", "section", "region", "tab-panel"]);
    const field = new Set(["search-input", "dropdown", "tab-bar"]);
    const action = new Set(["button", "button-group"]);
    function slots(n) {
      if (n.type === "form" && !n.surface && children.get(n.id)?.length === 1 &&
          children.get(n.id)[0].visualType === "search-input") return children.get(n.id);
      if (!n.surface && ["section", "group", "input-group"].includes(n.type)) {
        return (children.get(n.id) || []).flatMap(slots);
      }
      return [n];
    }

    for (const table of nodes) {
      if (table.type !== "table" && table.type !== "data-grid") continue;
      let { left, right, top } = table.rect;
      let parent = byId.get(table.parentId);
      // A scrolling grid can be wider than its visible frame. Only step
      // through flush frames, never a separate card or a titled panel.
      while (parent && frame.has(parent.type) && parent.visualType !== "card" &&
             Math.abs(parent.rect.top - top) <= 4) {
        left = Math.max(left, parent.rect.left);
        right = Math.min(right, parent.rect.right);
        top = parent.rect.top;
        parent = byId.get(parent.parentId);
      }
      if (!parent || right - left < 240) continue;
      let owner = parent;
      while (owner && !["form", "toolbar", "navigation", "table", "data-grid"].includes(owner.type)) {
        owner = byId.get(owner.parentId);
      }
      if (owner) continue;

      // A titled strip may be painted separately, flush with the top of
      // a scrolling table. Look for its bottom row, leaving the title alone.
      left = Math.max(left, parent.rect.left);
      right = Math.min(right, parent.rect.right);
      const strip = (children.get(parent.id) || []).find(n => n.visualType === "panel" &&
        Math.abs(n.rect.bottom - top) <= 2 && Math.abs(n.rect.left - left) <= 4 &&
        Math.abs(n.rect.right - right) <= 4 && n.rect.height <= 240 &&
        children.get(n.id)?.some(c => c.type === "heading"));
      if (strip) parent = strip;

      // Controls can be positioned on another layer over the table's panel.
      const members = children.get(parent.id).filter(n => n.parentId === parent.id);
      if (parent.visualType === "panel") {
        for (const n of children.get(parent.parentId) || []) {
          if (n !== parent && n.parentId === parent.parentId && rectContains(parent.rect, n.rect)) members.push(n);
        }
      }
      let row = members.filter(n => n.rect.right > left && n.rect.left < right &&
        n.rect.bottom <= top + 1 && n.rect.bottom >= top - 32);
      // On a narrow strip the last action may wrap onto its own line.
      // Require a query plus adjacent controls on the preceding line.
      let wrapped;
      if (strip && right - left <= 540 && row.length === 1 && row[0].visualType === "button" &&
          row[0].rect.height <= 56 && Math.abs(row[0].rect.left - left) <= 16) {
        wrapped = row[0];
        const query = members.find(n => n.rect.bottom <= wrapped.rect.top &&
          wrapped.rect.top - n.rect.bottom <= 24 && slots(n).some(part => part.visualType === "search-input"));
        if (!query) continue;
        // A short icon beside a tall query box leaves a larger gap below it.
        // Read controls crossing the same centerline as one row.
        const middle = (query.rect.top + query.rect.bottom) / 2;
        row = members.filter(n => n.rect.top < middle && n.rect.bottom > middle);
        if (row.length < 2) continue;
      }
      // A filter form may wrap to two lines on a small screen. It is a
      // toolbar visually when the controls and table share the same width.
      if (row.length === 1) {
        const band = row[0];
        const form = band.type === "panel-header" && children.get(band.id)?.length === 1 ?
          children.get(band.id)[0] : band;
        if (form.type !== "form" || Math.abs(band.rect.left - left) > 16 ||
            Math.abs(band.rect.right - right) > 16 || band.rect.height > 144) continue;
        const parts = (children.get(form.id) || []).flatMap(slots);
        if (parts.length >= 3 && parts.some(n => n.visualType === "search-input") &&
            parts.some(n => n.visualType === "dropdown") && parts.some(n => action.has(n.visualType)) &&
            parts.every(n => field.has(n.visualType) || action.has(n.visualType))) {
          form.visualType = "toolbar";
          form.purpose = "actions";
          form.evidence.push("search, filters and actions in a strip immediately above the table");
        }
        continue;
      }
      if (row.length < 2 || row.length > 12) continue;
      row.sort((a, b) => a.rect.left - b.rect.left);
      const rect = row.map(n => n.rect).reduce(mergeRects);
      if (Math.abs(rect.left - left) > 16 || Math.abs(rect.right - right) > (wrapped ? 40 : 16) ||
          rect.height > 64 || row.some(({ rect: r }, i) => r.height < 18 ||
            Math.abs(r.top + r.bottom - rect.top - rect.bottom) > 12 ||
            (i && row[i - 1].rect.right > r.left + 2))) continue;

      // On phones, a full-width query field may sit one line above the
      // dropdown and action. Require both edges to match the lower line.
      if (wrapped) {
        row.push(wrapped);
        Object.assign(rect, mergeRects(rect, wrapped.rect));
      } else if (rect.width <= 540 && row.some(n => n.type === "dropdown") && row.some(n => action.has(n.type))) {
        const above = members.filter(n => n.visualType === "search-input" && n.rect.bottom <= rect.top &&
          rect.top - n.rect.bottom <= 16 && Math.abs(n.rect.left - rect.left) <= 4 &&
          Math.abs(n.rect.right - rect.right) <= 4);
        if (above.length === 1) {
          row.unshift(above[0]);
          Object.assign(rect, mergeRects(rect, above[0].rect));
        }
      }
      const parts = row.flatMap(slots);
      const existing = row.find(n => n.type === "toolbar");
      const filters = parts.filter(n => n === existing || field.has(n.visualType)).map(n => n.visualType);
      const scopedSearch = filters.length === 2 && filters.includes("search-input") && filters.includes("dropdown");
      const looksLikeAction = n => {
        if (action.has(n.visualType)) return true;
        const style = items.get(n.id)?.styles;
        return n.type === "link" && style && n.rect.height >= 28 &&
          (!isTransparent(style.backgroundColor) || Math.abs(n.rect.width - n.rect.height) <= 2);
      };
      const compactActions = strip && rect.width <= 540 && parts.length === 2 &&
        parts.every(n => looksLikeAction(n) && n.rect.width >= rect.width * 0.4);
      if (existing?.confidence === "high" || !parts.some(n => action.has(n.visualType)) ||
          (filters.length !== 1 && !scopedSearch && !compactActions) ||
          parts.some(n => n !== existing && !field.has(n.visualType) && !looksLikeAction(n))) continue;
      const evidence = "aligned row of controls spanning the table immediately below";
      const toolbar = existing || create("toolbar", rect, [], parent.id);
      if (!existing) nodes.push(toolbar);
      toolbar.parentId = parent.id;
      toolbar.rect = rect;
      toolbar.purpose = "actions";
      toolbar.evidence.push(evidence);
      for (const n of row) if (n !== toolbar) n.parentId = toolbar.id;
    }
  }

  // Read short lines inside a painted surface in visual order. A dashboard
  // caption and its value often have no heading, or sit in separate layers.
  function surfaceText(surfaces, ordered, byId) {
    const candidates = surfaces.filter(n => n.rect.width >= 120 && n.rect.height >= 56 &&
      n.rect.width < innerWidth * 0.98 && n.rect.height < innerHeight * 1.5);
    if (!candidates.length) return new Map();
    const lines = new Map();
    for (const { el, styles, rect } of ordered) {
      if (!styles || !hasDirectText(el) || rect.height < 10 || rect.width < 5) continue;
      const owner = candidates.find(n => rect.top >= n.rect.top && rect.top < n.rect.top + 144 &&
        rectContains(n.rect, rect));
      if (!owner || el.closest(editable + ",button,a,label,[role=button],table,[role=grid]")) continue;
      const text = Array.from(el.childNodes).filter(n => n.nodeType === Node.TEXT_NODE)
        .map(n => n.data).join(" ").trim().replace(/\s+/g, " ");
      if (!text || text.length > 72) continue;
      if (!lines.has(owner)) lines.set(owner, []);
      lines.get(owner).push({ text, rect, size: parseFloat(styles.fontSize), weight: parseFloat(styles.fontWeight) });
    }

    const metrics = new Map();
    for (const [panel, parts] of lines) {
      parts.sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);
      const title = parts.find(p => p.rect.top - panel.rect.top <= 56 && /\p{L}/u.test(p.text));
      if (!title) continue;
      const children = panel.childIds.map(id => byId.get(id));
      const content = children.some(n => ["table", "data-grid", "chart", "form", "tab-bar"].includes(n.type));
      if (content && !panel.name && title.weight >= 550 && title.size >= 15 &&
          !children.some(n => n.type === "heading")) {
        panel.name = title.text;
        panel.evidence.push("prominent title above panel content");
      }
      if (content || panel.rect.height > 320 || title.text.length > 48) continue;
      // Compact counters often show "132 Sales" over "12 waiting payments".
      // Require a second, quieter count on the same axis before accepting it.
      if (panel.rect.height <= 104 && title.weight >= 500 && /^\p{Nd}[\p{Nd}.,]*\s+\p{L}/u.test(title.text) &&
          parts.some(p => p !== title && p.rect.top >= title.rect.bottom - 2 && p.weight < title.weight &&
            Math.abs(p.rect.left - title.rect.left) <= 4 && /^\p{Nd}/u.test(p.text))) {
        metrics.set(panel, title.text.replace(/^[\p{Nd}.,]+\s+/u, ""));
        continue;
      }
      const value = parts.find(p => p.rect.top >= title.rect.bottom - 3 &&
        Math.abs(p.rect.left - title.rect.left) <= 16 && p.size >= Math.max(18, title.size * 1.25) &&
        p.text.length <= 28 && /\p{Nd}/u.test(p.text) && !/\p{L}{5}/u.test(p.text));
      if (value) metrics.set(panel, title.text);
    }
    return metrics;
  }

  // Combine visual observations before naming, measuring gaps, assigning
  // findings, or linking controls. A region can have zero, one or many sources.
  function composeRegions(model, byId, ordered, paint, elementToComponent, layoutItems) {
    const { nodes, rootId } = model;
    const items = new Map(ordered.map(item => [getUxlyId(item.el), item]));
    const aliases = new Map();
    const columns = [];
    let serial = 0;
    function create(type, rect, evidence, parentId = rootId) {
      const node = { id: "visual-" + ++serial, type, visualType: type, purpose: type, name: "",
        confidence: "medium", evidence, selector: "", rect, parentId, childIds: [] };
      byId.set(node.id, node);
      nodes.push(node);
      return node;
    }
    function merge(from, into) {
      if (from.id === into.id) return;
      aliases.set(from.id, into.id);
      into.name ||= from.name;
    }
    function resolve(id) {
      while (aliases.has(id)) id = aliases.get(id);
      return id;
    }
    function addGroup(type, members, evidence) {
      const rect = members.map(m => m.rect).reduce(mergeRects);
      const group = create(type, rect, evidence, members[0].parentId);
      if (type === "toolbar") group.purpose = "actions";
      for (const child of members) child.parentId = group.id;
    }
    inferVisualSearch(nodes, byId, items);
    inferFloatingSurfaces(nodes, items);
    inferVisualControls(nodes, byId, items, merge, addGroup);

    for (const { type, rect, evidence, parts, confidence } of visualColumns(layoutItems, paint.rails)) {
      const layerIds = parts.map(item => getUxlyId(item.el));
      const layers = layerIds.map(id => byId.get(id)).filter(n => n &&
        ["panel", "section", "main-content", "region", "group"].includes(n.type));
      const region = layers.length === 1 ? layers[0] : create(type, rect, evidence);
      Object.assign(region, { type, visualType: type, purpose: type, rect, confidence, evidence, parentId: rootId });
      delete region.surface;
      if (layerIds.length > 1) evidence.push("overlapping or continuous layers");
      for (const other of layers) merge(other, region);
      for (const id of layerIds) if (!byId.has(id)) elementToComponent[id] = region.id;
      columns.push(region);
    }

    // Work from the controls outwards so an arbitrary number of layers
    // around the same toolbar collapses to one visible group.
    for (let i = nodes.length - 1; i > 0; i--) {
      const node = nodes[i];
      if (aliases.has(node.id)) continue;
      const r = node.rect;
      if (node.type === "panel" && r.width >= innerWidth * 0.95 && r.height >= innerHeight * 0.9 &&
          columns.some(c => rectContains(r, c.rect))) {
        aliases.set(node.id, rootId);
        continue;
      }
      if (node.childIds.length !== 1) continue;
      const child = byId.get(resolve(node.childIds[0]));
      if (child === node || !rectContains(r, child.rect) ||
          r.width - child.rect.width > 20 || r.height - child.rect.height > 20) continue;
      if (node.type === "toolbar" && ["toolbar", "button-group"].includes(child.type)) {
        merge(child, node);
      } else if (child.type === "toolbar" && ["section", "panel", "group"].includes(node.type)) {
        child.parentId = node.parentId;
        child.rect = r;
        merge(node, child);
      }
    }

    // A colored rectangle becomes a group only when it organizes content.
    // A picture, swatch or decorative strip alone is insufficient.
    for (const rect of paint.panels) {
      const matches = nodes.some(n => n.id !== rootId && !aliases.has(n.id) &&
        ["left", "right", "top", "bottom"].every(k => Math.abs(n.rect[k] - rect[k]) <= 8));
      if (matches) continue;
      const inside = nodes.filter(n => rectContains(rect, n.rect));
      if (!inside.some(n => n.type === "heading") ||
          !inside.some(n => ["link", "button", "text-input", "dropdown", "list"].includes(n.type))) continue;
      const panel = create("panel", rect, ["continuous fill around a heading and content in rendered pixels"]);
      panel.surface = { background: true, border: false, shadow: false };
    }

    // Concentric surfaces without an independent edge are one panel. Narrow
    // strips flush against a card's edges are its header and footer.
    const panels = nodes.filter(n => n.surface && !aliases.has(n.id));
    for (const node of panels) {
      const outer = byId.get(node.parentId);
      if (!outer?.surface || aliases.has(outer.id) || !rectContains(outer.rect, node.rect)) continue;
      const r = node.rect, b = outer.rect;
      if (b.width - r.width > 6) continue;
      if (b.height - r.height <= 6 && !node.surface.shadow && !node.surface.border && node.type === "panel") {
        merge(node, outer);
      } else if ((outer.visualType === "card" || (outer.visualType === "panel" &&
          (outer.surface.border || outer.surface.shadow) && !node.surface.shadow &&
          (node.surface.bottomBorder || node.surface.border))) && ["card", "panel"].includes(node.type) &&
          r.height < b.height * 0.6 && (r.top - b.top < 3 || b.bottom - r.bottom < 3)) {
        const part = r.top - b.top < 3 ? "panel-header" : "panel-footer";
        node.type = node.visualType = node.purpose = part;
        node.evidence.push("flush strip at surface edge");
        delete node.surface;
      }
    }

    const remaining = nodes.filter(n => !aliases.has(n.id));
    // A control painted on a separate layer belongs to the surface underneath
    // it. Prefer the smallest containing surface. Keep existing subgroups and
    // scrolling contents together, including children extending off their edge.
    const surfaces = panels.filter(n => n.surface && !aliases.has(n.id))
      .sort((a, b) => rectArea(a.rect) - rectArea(b.rect));
    const layout = new Set([rootId, ...columns.map(n => n.id)]);
    function wouldCycle(parent, node) {
      for (let p = parent; p; p = byId.get(resolve(p.parentId))) {
        if (p === node) return true;
      }
      return false;
    }
    function enclosing(rect, current) {
      const area = rectArea(rect);
      const panel = surfaces.find(n => n !== current && rectArea(n.rect) > area &&
        rectContains(n.rect, rect) && n.rect.width < innerWidth * 0.97 && !wouldCycle(n, current));
      return panel || columns.find(n => rectContains(n.rect, rect));
    }
    for (const node of remaining) {
      node.childIds = [];
      if (layout.has(node.id)) continue;
      const owner = byId.get(resolve(node.parentId));
      node.parentId = owner.id;
      if (owner.id === rootId && node.type === "panel-header") {
        node.type = node.visualType = node.purpose = "header";
      }
      if (["dialog", "header", "footer", "top-bar"].includes(node.type)) continue;
      if (layout.has(owner.id) || owner.surface) {
        const surface = enclosing(node.rect, node);
        if (surface && (owner.id === rootId || !rectContains(owner.rect, node.rect) ||
            rectArea(surface.rect) < rectArea(owner.rect))) node.parentId = surface.id;
      }
    }
    inferVisualHeader(remaining, byId, create, ordered);
    inferTableToolbars(remaining, byId, create, items);
    for (const node of remaining) {
      if (node.parentId) byId.get(node.parentId).childIds.push(node.id);
    }

    // Repeated self-contained blocks with a title and an action or image
    // read as cards even when no framework component wraps them.
    const metrics = surfaceText(surfaces, ordered, byId);
    const peers = surfaces.filter(n => metrics.has(n) || (n.visualType === "panel" && n.rect.width >= 120 && n.rect.height >= 76 &&
      n.childIds.some(id => byId.get(id).type === "heading") &&
      n.childIds.some(id => ["button", "link", "media"].includes(byId.get(id).type))));
    for (const node of peers) {
      const r = node.rect;
      if (!peers.some(p => p !== node && metrics.has(p) === metrics.has(node) && Math.abs(r.width - p.rect.width) <= 6 &&
          Math.abs(r.height - p.rect.height) <= (metrics.has(node) ? Math.max(12, r.height * 0.25, p.rect.height * 0.25) : 12) &&
          (Math.abs(r.top - p.rect.top) <= 6 ||
            Math.abs(r.left - p.rect.left) <= 6) && !rectsOverlapOrAdjacent(r, p.rect, 0))) continue;
      node.visualType = "card";
      if (node.type === "panel") node.type = node.purpose = "card";
      if (metrics.has(node)) {
        node.purpose = "metric";
        node.name ||= metrics.get(node);
        node.evidence.push("repeated surface with a caption and emphasized numeric value");
      } else node.evidence.push("repeated aligned surface with title and content");
    }

    // Rebuild in reading order. IDs remain capture-local, even for CSS-only
    // regions with no corresponding DOM element.
    model.nodes = [];
    function visit(node) {
      model.nodes.push(node);
      const children = node.childIds.map(id => byId.get(id)).sort((a, b) =>
        a.rect.top - b.rect.top || a.rect.left - b.rect.left);
      node.childIds = children.map(n => n.id);
      let previous;
      for (const child of children) {
        const r = child.rect;
        if (node.id !== rootId && !rectContains(node.rect, r)) child.extendsParent = true;
        if (previous) {
          const a = previous.rect;
          const dx = Math.max(a.left, r.left) - Math.min(a.right, r.right);
          const dy = Math.max(a.top, r.top) - Math.min(a.bottom, r.bottom);
          child.previousSibling = { id: previous.id, gapX: Math.max(0, dx), gapY: Math.max(0, dy),
            overlapArea: Math.min(0, dx) * Math.min(0, dy) };
        }
        visit(child);
        previous = child;
      }
    }
    visit(byId.get(rootId));
    for (const id of aliases.keys()) byId.delete(id);
    for (const [id, item] of items) {
      const owner = resolve(elementToComponent[id]);
      if (owner) elementToComponent[id] = owner;
      else {
        const surface = enclosing(item.rect);
        if (surface) elementToComponent[id] = surface.id;
      }
    }
    return surfaces.filter(node => node.surface);
  }

  function buildPageModel(elements, charts, layoutItems, paint = { rails: [], panels: [] }) {
    const root = { id: "page", type: "page", visualType: "page", purpose: "page",
      selector: "body", parentId: null, childIds: [], name: document.title.slice(0, 120),
      rect: roundRect(document.body.getBoundingClientRect()), confidence: "high", evidence: ["document"] };
    const model = { version: 1, rootId: root.id, nodes: [root], relations: [] };
    const byId = new Map([[root.id, root]]);
    const byElement = new Map();
    const elementToComponent = {};
    // Keep off-canvas menus out of the visible tree. The independent
    // overflow and hit-test checks still inspect the underlying elements.
    const outside = new Set();
    const ltr = getComputedStyle(document.documentElement).direction === "ltr";
    elements = elements.filter(({ el, rect, styles }) => {
      if (rect.left < innerWidth && rect.right > 0) return true;
      const positioned = styles.position === "absolute" || styles.position === "fixed";
      if (!outside.has(el.parentElement) && !(positioned && (styles.position === "fixed" ||
          (ltr ? rect.right + scrollX <= 0 : rect.left + scrollX >= innerWidth)))) return true;
      outside.add(el);
      return false;
    });
    const items = new Map(elements.map(item => [item.el, item]));
    for (const { el, selector, rect } of charts) {
      if (!el.closest('[inert], [aria-hidden=true]')) items.set(el, { el, selector, rect, tag: "svg" });
    }

    // References can point backwards, forwards or outside a form. Resolve
    // endpoints first so even an unstyled description can get its own node.
    const referenced = new Map(), links = [];
    function link(from, type, to, source) {
      if (from === to || !items.has(from) || !items.has(to)) return;
      if (!referenced.has(from)) referenced.set(from, type === "labels" ? "label" :
        type === "describes" ? "description" : "control");
      if (!referenced.has(to)) referenced.set(to, "region");
      links.push({ from, type, to, source });
    }
    for (const { el, tag } of elements) {
      if (tag === "label") link(el, "labels", el.control, el.htmlFor ? "for" : "wrapping label");
      if (el.form && el.hasAttribute("form")) link(el, "belongs-to", el.form, "form");
      for (const attr of ["aria-controls", "aria-labelledby", "aria-describedby"]) {
        const ids = el.getAttribute(attr);
        if (!ids) continue;
        for (const id of new Set(ids.trim().split(/\s+/))) {
          const ref = document.getElementById(id);
          if (attr === "aria-controls") link(el, "controls", ref, attr);
          else link(ref, attr === "aria-labelledby" ? "labels" : "describes", el, attr);
        }
      }
    }

    function closestNode(el) {
      while (el && !byElement.has(el)) el = el.parentElement;
      return byElement.get(el) || root;
    }

    // Collect potential anchors and named controls. Geometry can join layers
    // or add an independent region before any edges are committed.
    const namedTypes = new Set(["heading", "button", "link", "label", "tab", "radio", "checkbox", "menu-item", "disclosure-button"]);
    const clean = text => (text || "").trim().replace(/\s+/g, " ").slice(0, 120);
    const labelText = ref => clean(componentText(ref) || ref?.getAttribute("alt"));
    const ordered = charts.length ? Array.from(document.body.querySelectorAll("*"), el => items.get(el)).filter(Boolean) : elements;
    for (const item of ordered) {
      const { el, selector, rect, tag, styles } = item;
      const parent = closestNode(el.parentElement);
      const classification = tag === "svg" ?
        { type: "chart", visualType: "chart", purpose: "data", confidence: "medium", evidence: ["SVG chart signals"] } :
        classifyComponent(item, parent, referenced.get(el), items);
      const id = getUxlyId(el);
      if (!classification) {
        if (parent !== root) elementToComponent[id] = parent.id;
        continue;
      }

      // Label text can come from an offscreen or visually hidden reference.
      // Only rendered nodes participate in the geometric graph.
      const labelledBy = (el.getAttribute("aria-labelledby") || "").trim();
      let name = labelledBy && clean(labelledBy.split(/\s+/).map(id => labelText(document.getElementById(id))).join(" "));
      name ||= clean(el.getAttribute("aria-label") || el.getAttribute("alt"));
      if (!name && el.matches("input,textarea,select,button") && el.labels?.length) {
        name = clean(Array.from(el.labels, labelText).join(" "));
      }
      if (!name && namedTypes.has(classification.type)) name = clean(componentText(el));
      const node = { id, ...classification, name, selector, rect, parentId: parent.id, childIds: [] };
      if (node.surface) {
        node.surface.radius = styles.borderRadius;
        node.surface.bottomBorder = parseFloat(styles.borderBottomWidth) > 0;
      }
      if (styles) {
        node.layout = {
          display: styles.display, position: styles.position, gap: styles.gap,
          padding: [styles.paddingTop, styles.paddingRight, styles.paddingBottom, styles.paddingLeft].map(parseFloat),
        };
      }
      parent.childIds.push(id);
      model.nodes.push(node);
      byId.set(id, node);
      byElement.set(el, node);
      elementToComponent[id] = id;
    }

    const panels = composeRegions(model, byId, ordered, paint, elementToComponent, layoutItems);
    for (const [el, node] of byElement) if (!byId.has(node.id)) byElement.delete(el);
    const relationKeys = new Set();
    for (const { from, to, type, source } of links) {
      const a = elementToComponent[getUxlyId(from)], b = elementToComponent[getUxlyId(to)];
      const key = [a, type, b].join("/");
      if (!a || !b || a === b || relationKeys.has(key)) continue;
      relationKeys.add(key);
      model.relations.push({ from: a, to: b, type, confidence: "high", evidence: [source] });
    }
    // A single owned heading is a useful display name, not an ARIA assertion.
    for (const node of model.nodes) {
      if (!regionTypes.has(node.type) || node.name) continue;
      const headings = node.childIds.map(id => byId.get(id)).flatMap(child =>
        child.type === "panel-header" ? child.childIds.map(id => byId.get(id)) : [child])
        .filter(child => child.type === "heading" && child.name);
      if (headings.length === 1) node.name = headings[0].name;
    }

    // Build element → component mapping (smallest containing component wins)
    // Map each element's uxlyId to its smallest containing component's uxlyId
    function context(el, types) {
      let node = byId.get(elementToComponent[getUxlyId(el)]);
      while (node && !types.includes(node.type)) node = byId.get(node.parentId);
      return node?.type;
    }

    // Project the same visual tree. Members of one surface need not occupy
    // adjacent DOM slots, and a synthetic group has no element of its own.
    const units = new Map(model.nodes.map(node => [node.id, { type: node.type, rect: node.rect,
      selector: node.selector, uxlyId: node.id, ownMemberCount: 0, members: [] }]));
    for (const { el, tag, selector, rect } of ordered) {
      const owner = units.get(elementToComponent[getUxlyId(el)]);
      if (!owner) continue;
      owner.ownMemberCount++;
      if (owner.members.length < 20) owner.members.push({ tag, selector, rect });
    }
    for (let i = model.nodes.length - 1; i > 0; i--) {
      const node = model.nodes[i], unit = units.get(node.id);
      unit.children = node.childIds.map(id => units.get(id));
      unit.memberCount = unit.ownMemberCount;
      for (const child of unit.children) {
        unit.memberCount += child.memberCount;
        if (unit.members.length < 20) unit.members.push(...child.members.slice(0, 20 - unit.members.length));
      }
    }
    const visualUnits = root.childIds.map(id => units.get(id));
    return { model, visualUnits, byElement, byId, elementToComponent, panels, context };
  }

  function analyzePageStructure(model) {
    const nodes = new Map(model.nodes.map(node => [node.id, node]));
    const patterns = [], issues = [];
    const isPanel = node => ["panel", "card"].includes(node.visualType);
    const isTable = node => node.type === "table" || node.type === "data-grid";
    const isBody = node => isTable(node) || node.type === "list" || node.type === "chart";
    const isPager = node => node.type === "pagination" || node.purpose === "pagination";

    function ancestor(node, matches) {
      for (let parent = nodes.get(node.parentId); parent; parent = nodes.get(parent.parentId)) {
        if (matches(parent)) return parent;
      }
    }

    // Both elements must occupy the same column. A side rail is neither
    // above nor below the content it flanks.
    function placement(a, b) {
      const overlap = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      if (overlap < Math.min(a.width, b.width) / 2) return null;
      if (a.bottom <= b.top) return "above";
      if (a.top >= b.bottom) return "below";
      return null;
    }

    // A nested panel owns its own slots. Ignore lists inside toolbars,
    // navigation and tables when identifying the panel's main content.
    const slots = model.nodes.filter(node => node.visualType === "toolbar" || isBody(node));
    const owners = Map.groupBy(slots, node => ancestor(node, p =>
      isPanel(p) || isBody(p) || p.visualType === "toolbar" || p.type === "navigation" || isPager(p)));
    const observations = [];
    for (const [panel, parts] of owners) {
      if (!panel || !isPanel(panel) || parts.length !== 2) continue;
      const toolbar = parts.find(p => p.visualType === "toolbar"), body = parts.find(isBody);
      if (!toolbar || !body) continue;
      const position = placement(toolbar.rect, body.rect);
      if (position) observations.push({ panel, toolbar, body, position });
    }

    const peers = Map.groupBy(observations, ({ panel, body }) =>
      JSON.stringify([panel.parentId, panel.visualType, body.type]));
    for (const group of peers.values()) {
      const above = group.filter(item => item.position === "above");
      const below = group.filter(item => item.position === "below");
      const [support, exceptions] = above.length > below.length ? [above, below] : [below, above];
      if (support.length < 3 || exceptions.length > 1) continue;
      const { panel, body, position } = support[0];
      patterns.push({ type: "toolbar-placement", parentId: panel.parentId, bodyType: body.type,
        position, sampleSize: group.length, supportingIds: support.map(item => item.panel.id),
        outlierIds: exceptions.map(item => item.panel.id) });
      if (!exceptions.length) continue;
      const other = exceptions[0];
      issues.push({ category: "toolbar-placement-outlier", severity: "info", componentId: other.panel.id,
        toolbarId: other.toolbar.id, bodyId: other.body.id, expected: position, actual: other.position,
        message: `The toolbar in "${componentName(other.panel)}" is ${other.position} its ${body.type}. In ${support.length} of ${group.length} sibling panels it is ${position}. Check whether the difference is intentional.` });
    }

    // Only explicit control relationships establish which table a control
    // operates on. A search or pager controlling multiple targets is ambiguous.
    const targets = new Map();
    for (const relation of model.relations) {
      if (relation.type !== "controls" || !relation.evidence.includes("aria-controls")) continue;
      const source = nodes.get(relation.from);
      const control = source.type === "search-input" || isPager(source) ? source : ancestor(source, isPager);
      if (!control) continue;
      if (!targets.has(control)) targets.set(control, new Set());
      targets.get(control).add(nodes.get(relation.to));
    }
    const unlinked = new Set(), pagerCounts = new Map();
    for (const pager of model.nodes.filter(isPager)) {
      if (!targets.has(pager)) unlinked.add(ancestor(pager, isPanel));
      for (const table of targets.get(pager) || []) {
        pagerCounts.set(table, (pagerCounts.get(table) || 0) + 1);
      }
    }
    for (const [control, linked] of targets) {
      const [table] = linked;
      if (linked.size !== 1 || !isTable(table)) continue;
      const panel = ancestor(table, isPanel);
      if (control.type === "search-input") {
        if (!panel || ancestor(control, p => p === panel)) continue;
        const a = control.rect, b = panel.rect;
        if (a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom) continue;
        issues.push({ category: "detached-table-search", severity: "info", componentId: control.id,
          tableId: table.id, panelId: panel.id,
          message: `The search field "${componentName(control)}" sits outside the panel containing "${componentName(table)}". Check that the search scope is clear.` });
      } else if (placement(control.rect, table.rect) === "above") {
        if (pagerCounts.get(table) !== 1 || unlinked.has(panel)) continue;
        issues.push({ category: "pagination-before-table", severity: "info", componentId: control.id,
          tableId: table.id,
          message: `Pagination for "${componentName(table)}" appears only above it. Check whether readers need page controls after the last row.` });
      }
    }

    const actions = model.nodes.filter(node => node.type === "button" && node.purpose === "primary-action");
    for (const group of Map.groupBy(actions, node => node.parentId).values()) {
      if (group.length < 3) continue;
      const dialog = ancestor(group[0], p => p.type === "dialog");
      if (!dialog) continue;
      const row = group.slice().sort((a, b) => a.rect.left - b.rect.left);
      const center = node => (node.rect.top + node.rect.bottom) / 2;
      if (row.some((node, i) => Math.abs(center(node) - center(row[0])) > 8 ||
          (i && node.rect.left < row[i - 1].rect.right))) continue;
      issues.push({ category: "competing-primary-actions", severity: "info", componentId: dialog.id,
        buttonIds: row.map(node => node.id),
        message: `The dialog "${componentName(dialog)}" presents ${row.length} primary actions in one row. Check which action should stand out.` });
    }
    return { patterns, issues };
  }

  // ─── Chart Detection ─────────────────────────────────────

  function detectCharts() {
    const CHART_KEYWORDS = /chart|graph|plot|series|axis|legend|tick|grid|recharts|apexcharts|highcharts|d3|vizualization|sparkline/i;
    const svgs = document.querySelectorAll("svg");
    const charts = [];

    for (const svg of svgs) {
      if (!isVisible(svg)) continue;
      const rect = svg.getBoundingClientRect();
      // Charts are large — skip icon-sized SVGs
      if (rect.width < 100 || rect.height < 60) continue;

      let score = 0;

      // Check class/id on SVG or ancestors (up to 3 levels)
      let el = svg;
      for (let i = 0; i < 4 && el; i++) {
        const cls = (el.className && typeof el.className === "string") ? el.className : "";
        const id = el.id || "";
        if (CHART_KEYWORDS.test(cls) || CHART_KEYWORDS.test(id)) { score += 3; break; }
        el = el.parentElement;
      }

      // Check for data attributes with chart keywords
      for (const attr of svg.attributes) {
        if (CHART_KEYWORDS.test(attr.name) || CHART_KEYWORDS.test(attr.value)) { score += 2; break; }
      }

      // Has <text> elements (axis labels, tick marks)
      const textEls = svg.querySelectorAll("text");
      if (textEls.length >= 2) score += 2;
      if (textEls.length >= 6) score += 1; // many labels = likely axis ticks

      // Has many paths/rects/lines (data visualization)
      const shapes = svg.querySelectorAll("path, rect, line, circle, polyline");
      if (shapes.length >= 5) score += 1;
      if (shapes.length >= 15) score += 1;

      // Has <g> groups (chart layers)
      const groups = svg.querySelectorAll("g");
      if (groups.length >= 3) score += 1;

      // Size heuristic: larger SVGs more likely charts
      if (rect.width > 200 && rect.height > 150) score += 1;

      if (score >= 3) {
        charts.push({
          el: svg, selector: getSelector(svg),
          rect: roundRect(rect),
          textCount: textEls.length,
          shapeCount: shapes.length,
          confidence: Math.min(score, 10),
        });
      }
    }
    return charts;
  }

  // ─── Analysis: Spacing ────────────────────────────────────

  function analyzeSpacing(elements) {
    const textEls = elements.filter((item) => {
      return ["p", "li", "td", "label", "h1", "h2", "h3", "h4", "h5", "h6", "div"].includes(item.tag) &&
        hasDirectText(item.el) && item.el.textContent.trim().length > 0;
    });
    textEls.sort((a, b) => a.rect.top - b.rect.top);

    const issues = [];
    for (let i = 0; i < textEls.length - 1; i++) {
      const a = textEls[i], b = textEls[i + 1];
      if (a.el.parentElement !== b.el.parentElement) continue;
      const involvesHeading = /^h[1-6]$/.test(a.tag) || /^h[1-6]$/.test(b.tag);
      if (!involvesHeading) continue;
      const xOverlap = Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left);
      if (xOverlap < Math.min(a.rect.width, b.rect.width) * 0.5) continue;
      if (isAncestor(a.el, b.el) || isAncestor(b.el, a.el)) continue;
      const gap = b.rect.top - a.rect.bottom;
      const avgFontSize = (parseFloat(a.styles.fontSize) + parseFloat(b.styles.fontSize)) / 2;
      // Same-size title/subtitle pairs often form a single multiline heading.
      // Account for leading as well as margins when measuring breathing room.
      if (a.styles.fontSize === b.styles.fontSize && a.styles.lineHeight === b.styles.lineHeight &&
          a.styles.fontWeight === b.styles.fontWeight) continue;
      const leading = item => Math.max(0, (parseFloat(item.styles.lineHeight) || 0) - parseFloat(item.styles.fontSize));
      if (gap + (leading(a) + leading(b)) / 2 >= avgFontSize * 0.25) continue;
      if (gap >= 0 && gap < avgFontSize * 0.25 && gap < 4) {
        if (a.tag === "span" || b.tag === "span") continue;
        issues.push({
          elementA: { selector: a.selector, tag: a.tag, fontSize: a.styles.fontSize },
          elementB: { selector: b.selector, tag: b.tag, fontSize: b.styles.fontSize },
          gap: Math.round(gap), avgFontSize: Math.round(avgFontSize),
        });
      }
    }
    return issues;
  }

  // ─── Analysis: WCAG Contrast ──────────────────────────────

  function isLargeText(styles) {
    // WCAG's 18pt regular / 14pt bold thresholds are in points. Computed
    // font sizes are CSS pixels, with 96px per inch and 72pt per inch.
    const points = parseFloat(styles.fontWeight) >= 700 ? 14 : 18;
    return parseFloat(styles.fontSize) >= points * 96 / 72;
  }

  function analyzeContrast(elements, unverified, coverage) {
    const issues = [];
    for (const item of elements) {
      if (!hasDirectText(item.el)) continue;
      if (item.el.closest('[aria-hidden="true"]')) continue;
      // Skip elements whose visible text is empty/whitespace (e.g. conditional-visibility placeholders)
      const visibleText = item.el.textContent.trim();
      if (!visibleText || visibleText.length === 0) continue;
      // Skip elements that are effectively invisible (near-zero dimensions)
      if (item.rect.width < 2 || item.rect.height < 2) continue;
      const bg = getEffectiveBackgroundColor(item.el);
      const fg = bg && getEffectiveTextColor(item.el, bg);
      if (!fg) {
        unverified.push(item.selector);
        continue;
      }
      const ratio = contrastRatio(relativeLuminance(fg), relativeLuminance(bg));
      coverage.fallbackElements++;
      const isLarge = isLargeText(item.styles);
      const required = isLarge ? 3 : 4.5;
      if (ratio < required) {
        issues.push({
          selector: item.selector, tag: item.tag, uxlyId: getUxlyId(item.el),
          fontSize: item.styles.fontSize, fontWeight: item.styles.fontWeight,
          fgColor: `rgb(${Math.round(fg.r)}, ${Math.round(fg.g)}, ${Math.round(fg.b)})`,
          cssFgColor: item.styles.color,
          bgColor: `rgb(${Math.round(bg.r)}, ${Math.round(bg.g)}, ${Math.round(bg.b)})`,
          ratio: Math.round(ratio * 100) / 100, required, isLarge,
        });
      }
    }
    return issues;
  }

  function reportUnverifiedContrast(findings, selectors) {
    if (!selectors.length) return;
    findings.push({ severity: "info", category: "contrast-unverified",
      message: `Contrast needs rendered pixels for ${selectors.length} text elements, including "${selectors[0]}". Scan them in the viewport to check their painted colors.` });
  }

  // ─── Analysis: Tap Targets ────────────────────────────────

  function isPointerTarget(item) {
    return item.isInteractive && !item.el.matches(":disabled") && !item.el.closest("[inert]") &&
      getComputedStyle(item.el).pointerEvents !== "none";
  }

  function analyzeTapTargets(elements) {
    const interactive = elements.filter(isPointerTarget);

    // WCAG 2.2 SC 2.5.8 spacing exception. The 24px circle around a small
    // target must clear each neighbor's box and any other small target's circle.
    function hasEnoughSpace(item) {
      const x = (item.rect.left + item.rect.right) / 2;
      const y = (item.rect.top + item.rect.bottom) / 2;
      return interactive.every((other) => {
        if (other === item) return true;
        const r = other.rect;
        const dx = Math.max(0, r.left - x, x - r.right);
        const dy = Math.max(0, r.top - y, y - r.bottom);
        if (Math.hypot(dx, dy) < 12) return false;
        return Math.min(r.width, r.height) >= 24 ||
          Math.hypot(x - (r.left + r.right) / 2, y - (r.top + r.bottom) / 2) >= 24;
      });
    }

    // Only flag truly tiny targets (< 24px) — 44px is a mobile guideline, not a desktop rule.
    // 24-44px is noted as info only if there are many.
    const tooSmall = [];
    let smallCount = 0; // 24-44px range
    for (const item of interactive) {
      if (item.rect.width <= 0 || item.rect.height <= 0) continue;
      // WCAG's target-size criterion exempts inline links. Flex/grid layout can
      // blockify such links, so identify them by the absence of a visual box.
      if (item.tag === "a") {
        const hasBox = !isTransparent(item.styles.backgroundColor) ||
          (parseFloat(item.styles.borderTopWidth) > 0 && item.styles.borderTopStyle !== "none") ||
          [item.styles.paddingTop, item.styles.paddingRight, item.styles.paddingBottom, item.styles.paddingLeft]
            .some((value) => parseFloat(value) > 0);
        if (!hasBox && !item.el.querySelector("img, svg, picture")) continue;
      }
      // Skip textareas and text inputs — they often auto-grow on focus/input
      if (item.tag === "textarea") continue;
      if (item.tag === "input" && (!item.el.type || item.el.type === "text" || item.el.type === "search" || item.el.type === "email" || item.el.type === "url")) {
        // Only skip if one dimension is reasonable (>= 24px) — truly tiny inputs are still flagged
        if (Math.max(item.rect.width, item.rect.height) >= 24) continue;
      }
      const minDim = Math.min(item.rect.width, item.rect.height);
      if (minDim < 24) {
        if (hasEnoughSpace(item)) continue;
        tooSmall.push({
          selector: item.selector, tag: item.tag,
          width: item.rect.width, height: item.rect.height,
        });
      } else if (minDim < 44) {
        smallCount++;
      }
    }

    const tooCrowded = [];
    interactive.sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);
    for (let i = 0; i < interactive.length; i++) {
      for (let j = i + 1; j < interactive.length; j++) {
        const a = interactive[i], b = interactive[j];
        if (b.rect.top - a.rect.bottom > 60) break;
        const hGap = Math.max(0, Math.max(a.rect.left - b.rect.right, b.rect.left - a.rect.right));
        const vGap = Math.max(0, Math.max(a.rect.top - b.rect.bottom, b.rect.top - a.rect.bottom));
        const gap = Math.max(hGap, vGap);
        if (gap > 0 && gap < 8) {
          // Skip vertically stacked links/items inside nav or sidebar — small vertical gaps are expected
          const isVerticalGap = vGap > 0 && vGap >= hGap;
          const inNav = page.context(a.el, ["navigation", "pagination", "sidebar"]);
          if (isVerticalGap && inNav) continue;

          tooCrowded.push({
            selectorA: a.selector, selectorB: b.selector, gap: Math.round(gap),
          });
        }
      }
    }
    return { tooSmall, tooCrowded, smallCount };
  }

  // ─── Analysis: Sibling Alignment ──────────────────────────

  function analyzeSiblingAlignment(elements) {
    const byParent = new Map();
    for (const item of elements) {
      const parent = item.el.parentElement;
      if (!parent) continue;
      // Skip SVG internals — parent or child inside an SVG context
      if (parent.closest("svg, pre, code")) continue;
      if (["absolute", "fixed"].includes(item.styles.position)) continue;
      if (!byParent.has(parent)) byParent.set(parent, []);
      byParent.get(parent).push(item);
    }

    const issues = [];
    for (const [parent, children] of byParent) {
      if (children.length < 2) continue;

      // Check row peers (overlapping Y ranges)
      for (let i = 0; i < children.length; i++) {
        for (let j = i + 1; j < children.length; j++) {
          const a = children[i], b = children[j];
          // A heading and a call to action can have different optical offsets.
          if (a.tag !== b.tag && !(a.isInteractive && b.isInteractive)) continue;
          const minH = Math.min(a.rect.height, b.rect.height);
          const yOverlap = Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top);
          const xOverlap = Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left);
          if (xOverlap > 0 && yOverlap > 0) continue;

          if (yOverlap >= minH * 0.5) {
            const topDiff = Math.abs(a.rect.top - b.rect.top);
            const bottomDiff = Math.abs(a.rect.bottom - b.rect.bottom);
            const heightDiff = Math.abs(a.rect.height - b.rect.height);
            // Only treat as "centered" if the elements are actually different heights
            // (i.e., one is taller, centered within the other). Same-height elements
            // with matching top+bottom offsets are shifted, not centered.
            const isCentered = heightDiff > 1 && topDiff > 0 && bottomDiff > 0 && Math.abs(topDiff - bottomDiff) <= 1;
            const isBottomAligned = heightDiff > 1 && bottomDiff <= 1;
            if (topDiff >= 2 && topDiff <= 3 && !isCentered && !isBottomAligned) {
              issues.push({
                parentSelector: getSelector(parent),
                childA: a.selector, childB: b.selector,
                axis: "top", offset: topDiff,
              });
            }
          }

          const minW = Math.min(a.rect.width, b.rect.width);
          if (xOverlap >= minW * 0.5) {
            const leftDiff = Math.abs(a.rect.left - b.rect.left);
            const rightDiff = Math.abs(a.rect.right - b.rect.right);
            const widthDiff = Math.abs(a.rect.width - b.rect.width);
            // Only treat as "centered" if widths differ (one wider, centered within the other)
            const isCentered = widthDiff > 1 && leftDiff > 0 && rightDiff > 0 && Math.abs(leftDiff - rightDiff) <= 1;
            const isRightAligned = widthDiff > 1 && rightDiff <= 1;
            if (leftDiff >= 2 && leftDiff <= 3 && !isCentered && !isRightAligned) {
              issues.push({
                parentSelector: getSelector(parent),
                childA: a.selector, childB: b.selector,
                axis: "left", offset: leftDiff,
              });
            }
          }
        }
      }
    }
    return issues;
  }

  // ─── Analysis: Repeated Item Gaps ─────────────────────────

  function analyzeRepeatedItemGaps(elements) {
    const byParent = new Map();
    for (const item of elements) {
      const parent = item.el.parentElement;
      if (!parent || parent.closest("svg, pre, code")) continue;
      if (["absolute", "fixed"].includes(item.styles.position)) continue;
      if (!byParent.has(parent)) byParent.set(parent, []);
      byParent.get(parent).push(item);
    }

    const issues = [];
    for (const [parent, children] of byParent) {
      if (children.length < 3) continue;

      // Group by tag
      const byTag = {};
      for (const c of children) {
        if (!byTag[c.tag]) byTag[c.tag] = [];
        byTag[c.tag].push(c);
      }

      for (const [tag, group] of Object.entries(byTag)) {
        if (group.length < 3) continue;

        // Check size similarity (within 20%)
        const avgW = group.reduce((s, c) => s + c.rect.width, 0) / group.length;
        const avgH = group.reduce((s, c) => s + c.rect.height, 0) / group.length;
        const similar = group.filter((c) =>
          Math.abs(c.rect.width - avgW) < avgW * 0.2 &&
          Math.abs(c.rect.height - avgH) < avgH * 0.2
        );
        if (similar.length < 3) continue;

        // Determine layout direction
        const sortedY = [...similar].sort((a, b) => a.rect.top - b.rect.top);
        const sortedX = [...similar].sort((a, b) => a.rect.left - b.rect.left);
        const ySpread = sortedY[sortedY.length - 1].rect.top - sortedY[0].rect.top;
        const xSpread = sortedX[sortedX.length - 1].rect.left - sortedX[0].rect.left;

        const sorted = ySpread >= xSpread ? sortedY : sortedX;
        const isVertical = ySpread >= xSpread;

        const gaps = [];
        for (let i = 0; i < sorted.length - 1; i++) {
          const gap = isVertical
            ? sorted[i + 1].rect.top - sorted[i].rect.bottom
            : sorted[i + 1].rect.left - sorted[i].rect.right;
          gaps.push(gap);
        }

        if (gaps.length < 2) continue;
        const med = median(gaps);
        const maxDev = Math.max(...gaps.map((g) => Math.abs(g - med)));

        // Skip if gaps are huge — these aren't a real list, just same-tag siblings in a layout container
        if (med > 100) continue;
        // Skip if any gap is negative (overlapping items)
        if (gaps.some((g) => g < -5)) continue;
        // Only flag if items are actually adjacent siblings (no other elements between them)
        const allSiblings = Array.from(parent.children);
        const indices = similar.map((s) => allSiblings.indexOf(s.el)).filter((i) => i >= 0).sort((a, b) => a - b);
        const areConsecutive = indices.length >= 3 && indices.every((idx, i) => i === 0 || idx - indices[i - 1] <= 2);
        if (!areConsecutive) continue;

        // Split into consecutive runs — a heading or divider between items means separate groups
        const runs = [];
        let currentRun = [sorted[0]];
        for (let i = 1; i < sorted.length; i++) {
          const idxA = allSiblings.indexOf(sorted[i - 1].el);
          const idxB = allSiblings.indexOf(sorted[i].el);
          if (idxB - idxA > 1) {
            // Check if the sibling between them is a different tag (heading/divider)
            const between = allSiblings.slice(idxA + 1, idxB);
            const hasDivider = between.some(s => s.tagName.toLowerCase() !== tag);
            if (hasDivider) {
              runs.push(currentRun);
              currentRun = [sorted[i]];
              continue;
            }
          }
          currentRun.push(sorted[i]);
        }
        runs.push(currentRun);

        // Analyze each run independently
        for (const run of runs) {
          if (run.length < 3) continue;
          const runGaps = [];
          for (let i = 0; i < run.length - 1; i++) {
            const g = isVertical
              ? run[i + 1].rect.top - run[i].rect.bottom
              : run[i + 1].rect.left - run[i].rect.right;
            runGaps.push(g);
          }
          const runMed = median(runGaps);
          const runMaxDev = Math.max(...runGaps.map((g) => Math.abs(g - runMed)));
          // Skip if the gap ratio is extreme — not a real repeated list (just mismatched siblings)
          const minGap = Math.min(...runGaps.filter(g => g >= 0));
          const maxGap = Math.max(...runGaps);
          if (maxGap > 0 && maxGap / Math.max(minGap, 1) > 10) continue;
          // Skip if max deviation exceeds 2x the median — gaps vary too wildly
          if (runMed > 0 && runMaxDev > runMed * 2) continue;
          if (runMaxDev > 2 && runMed > 0) {
            issues.push({
              parentSelector: getSelector(parent),
              gaps: runGaps.map(Math.round),
              meanGap: Math.round(runMed),
              maxDeviation: Math.round(runMaxDev),
              childCount: run.length,
              direction: isVertical ? "vertical" : "horizontal",
            });
          }
        }
        // (runs-based analysis above replaces the original single-group check)
      }
    }
    return issues;
  }

  // ─── Analysis: Text Truncation ────────────────────────────

  function analyzeTextTruncation(elements) {
    function clampedLines(item) {
      const style = getComputedStyle(item.el);
      const standard = parseInt(style.lineClamp, 10);
      const lines = standard || parseInt(style.webkitLineClamp, 10);
      if (!(lines > 0) || style.writingMode !== "horizontal-tb") return false;
      // Chromium computes a clamped -webkit-box as flow-root and its
      // inline counterpart as inline-block. The property alone does nothing.
      if (!standard && (style.webkitBoxOrient !== "vertical" ||
          !["flow-root", "inline-block", "-webkit-box", "-webkit-inline-box"].includes(style.display))) return false;

      // A smaller fixed height can cut off text before the ellipsis.
      // Range rectangles include the lines hidden by the clamp.
      const rects = directTextRects(item.el);
      if (rects.length <= lines) return false;
      const top = rects[0].top;
      const lineHeight = parseFloat(style.lineHeight) || rects.find(r => r.top > top + 1)?.top - top;
      const height = item.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
      return Math.abs(height - lines * lineHeight) <= 1 && rects.some(r => r.top - top >= height - 1);
    }

    const issues = [];
    for (const item of elements) {
      if (!hasDirectText(item.el)) continue;
      const s = item.styles;
      const hasHiddenOverflow = s.overflow.includes("hidden") ||
        s.overflowX === "hidden" || s.overflowY === "hidden";
      if (!hasHiddenOverflow) continue;
      // Intentionally clipped skip links become visible on focus.
      if (item.el.matches(".sr-only, .visually-hidden") &&
          (getComputedStyle(item.el).clip !== "auto" || getComputedStyle(item.el).clipPath !== "none")) continue;

      const hClipped = item.scrollWidth > item.clientWidth + 1;
      const vClipped = item.scrollHeight > item.clientHeight + 1;
      if (!hClipped && !vClipped) continue;

      const ellipsis = vClipped ? !hClipped && clampedLines(item) : s.textOverflow === "ellipsis";
      issues.push({
        selector: item.selector, tag: item.tag,
        type: ellipsis ? "ellipsis" : "clipped",
        scrollWidth: item.scrollWidth, clientWidth: item.clientWidth,
        scrollHeight: item.scrollHeight, clientHeight: item.clientHeight,
      });
    }
    return issues;
  }

  // ─── Analysis: Z-Index Issues ─────────────────────────────

  function analyzeZIndex(elements) {
    const excessiveZIndex = [];
    const positioned = [];

    for (const item of elements) {
      const z = parseInt(item.styles.zIndex);
      if (isNaN(z)) continue;
      if (item.styles.position === "static") continue;

      if (z > 100 && !item.isInteractive) {
        // Skip off-canvas elements — likely collapsed sidebars, modals, off-canvas drawers
        if (item.rect.right >= -50 && item.rect.left <= window.innerWidth + 50) {
          excessiveZIndex.push({ selector: item.selector, zIndex: z });
        }
      }
      positioned.push({ ...item, z });
    }

    const blockedInteractive = [];
    const interactiveEls = positioned.filter(isPointerTarget);
    const nonInteractiveEls = positioned.filter((p) => !p.isInteractive && p.z > 0);

    const vw = window.innerWidth;

    for (const interactive of interactiveEls) {
      // Skip elements that are off-canvas horizontally — likely collapsed sidebars, off-canvas drawers
      // (Don't filter vertically — below-the-fold content in scrollable pages should still be checked)
      if (interactive.rect.right < -50 || interactive.rect.left > vw + 50) continue;

      // Skip elements inside overflow:hidden containers that clip them out of view
      let clippedAway = false;
      let ancestor = interactive.el.parentElement;
      while (ancestor && ancestor !== document.body) {
        const as = getComputedStyle(ancestor);
        if (as.overflow === "hidden" || as.overflowX === "hidden" || as.overflowY === "hidden") {
          const ar = ancestor.getBoundingClientRect();
          // If the interactive element is fully outside the clipped ancestor's bounds, skip it
          if (interactive.rect.right < ar.left || interactive.rect.left > ar.right ||
              interactive.rect.bottom < ar.top || interactive.rect.top > ar.bottom) {
            clippedAway = true;
            break;
          }
        }
        ancestor = ancestor.parentElement;
      }
      if (clippedAway) continue;

      // Skip tiny or zero-area elements (likely collapsed/hidden)
      if (interactive.rect.width < 5 || interactive.rect.height < 5) continue;

      for (const blocker of nonInteractiveEls) {
        if (blocker.z <= interactive.z) continue;
        // A stacking context's own z-index cannot block its children.
        // Clicks on a child of the target also reach the target.
        if (blocker.el.contains(interactive.el) || interactive.el.contains(blocker.el)) continue;
        // Skip blockers that are off-canvas horizontally
        if (blocker.rect.right < -50 || blocker.rect.left > vw + 50) continue;
        // Skip sticky-positioned blockers — they're meant to cover scrolled content
        if (blocker.styles.position === "sticky") continue;
        // Check if blocker fully covers the interactive element
        if (blocker.rect.left <= interactive.rect.left &&
            blocker.rect.top <= interactive.rect.top &&
            blocker.rect.right >= interactive.rect.right &&
            blocker.rect.bottom >= interactive.rect.bottom) {
          if (getComputedStyle(blocker.el).pointerEvents === "none") continue;
          // z-index values from separate stacking contexts aren't comparable.
          // Where possible, confirm the blocker wins the browser's hit test.
          const x = (interactive.rect.left + interactive.rect.right) / 2;
          const y = (interactive.rect.top + interactive.rect.bottom) / 2;
          const inView = x >= 0 && x < vw && y >= 0 && y < window.innerHeight;
          if (inView && !blocker.el.contains(document.elementFromPoint(x, y))) continue;
          const form = interactive.el.form;
          // A modal intentionally shields the page. Only cap the score for
          // a sole submit control confirmed unreachable at five hit points.
          const blockedSubmit = Boolean(inView && form && interactive.el.type === "submit" &&
            !document.querySelector('dialog[open], [aria-modal="true"]') &&
            Array.from(form.elements).filter(el => el.type === "submit" && !el.disabled && isVisible(el)).length === 1 &&
            [-1, 1].every(dx => [-1, 1].every(dy => blocker.el.contains(document.elementFromPoint(
              x + dx * interactive.rect.width * 0.35, y + dy * interactive.rect.height * 0.35)))));
          blockedInteractive.push({
            blockedSubmit,
            blockedSelector: interactive.selector,
            blockerSelector: blocker.selector,
            blockerZ: blocker.z, interactiveZ: interactive.z,
          });
          break;
        }
      }
    }

    return { excessiveZIndex, blockedInteractive };
  }

  // ─── Analysis: Section Spacing ────────────────────────────

  function analyzeSectionSpacing(elements) {
    const landmarkTags = new Set(["header", "main", "footer", "nav", "aside", "section"]);
    const landmarkRoles = new Set(["region", "banner", "main", "contentinfo", "navigation", "complementary"]);

    const landmarks = elements.filter((item) =>
      landmarkTags.has(item.tag) || landmarkRoles.has(item.el.getAttribute("role"))
    );

    if (landmarks.length < 3) return [];

    landmarks.sort((a, b) => a.rect.top - b.rect.top);

    const gaps = [];
    for (let i = 0; i < landmarks.length - 1; i++) {
      const a = landmarks[i], b = landmarks[i + 1];
      const gap = b.rect.top - a.rect.bottom;
      // Skip side-by-side landmarks (horizontally arranged, not stacked)
      const yOverlap = Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top);
      const minH = Math.min(a.rect.height, b.rect.height);
      if (minH > 0 && yOverlap > minH * 0.3) continue;
      // Skip negative gaps (overlapping) and absurdly large gaps (> 200px likely different layout zones)
      if (gap < 0 || gap > 200) continue;

      // Skip structural layout siblings (e.g., nav + aside inside same flex/grid wrapper)
      // These aren't "content sections" — their spacing is part of the app shell layout
      if (a.el.parentElement === b.el.parentElement) {
        const parentDisplay = getComputedStyle(a.el.parentElement).display;
        if (parentDisplay === "flex" || parentDisplay === "grid" || parentDisplay === "inline-flex" || parentDisplay === "inline-grid") continue;
      }
      // Skip parent-child relationships (one landmark wraps another)
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      // Skip gaps involving app shell elements (header, nav, footer) in different containers —
      // these are structural layout boundaries, not repeating content sections
      const shellTags = new Set(["header", "nav", "footer"]);
      const aIsShell = shellTags.has(a.el.tagName.toLowerCase()) || a.el.getAttribute("role") === "banner" || a.el.getAttribute("role") === "contentinfo" || a.el.getAttribute("role") === "navigation";
      const bIsShell = shellTags.has(b.el.tagName.toLowerCase()) || b.el.getAttribute("role") === "banner" || b.el.getAttribute("role") === "contentinfo" || b.el.getAttribute("role") === "navigation";
      if ((aIsShell || bIsShell) && a.el.parentElement !== b.el.parentElement) continue;
      if (a.el.nextElementSibling !== b.el || a.tag !== b.tag) continue;
      if (a.el.classList.length && b.el.classList.length &&
          ![...a.el.classList].some(name => b.el.classList.contains(name))) continue;

      gaps.push({
        parent: a.el.parentElement,
        sectionA: a.selector,
        sectionB: b.selector,
        gap,
      });
    }

    const issues = [];
    for (const siblings of Map.groupBy(gaps, g => g.parent).values()) {
      if (siblings.length < 2) continue;
      const med = median(siblings.map(g => g.gap));
      if (!med) continue;
      for (const { sectionA, sectionB, gap } of siblings) {
        if (Math.abs(gap - med) > med * 0.5) issues.push({ sectionA, sectionB, gap, medianGap: Math.round(med) });
      }
    }
    return issues;
  }

  // ─── Analysis: Icon Consistency ───────────────────────────

  function analyzeIconConsistency() {
    // Collect small SVG/img elements that look like icons
    // Look in interactive elements and also flex containers with text siblings
    const iconEls = document.querySelectorAll([
      "button svg", "a svg", "[role=button] svg",
      "button img", "a img", "[role=button] img",
      // Also standalone icons in flex rows (status messages, icon+text pairs)
      ":is(div, span, li, p) > svg",
      ":is(div, span, li, p) > img",
    ].join(", "));
    const icons = [];

    for (const el of iconEls) {
      // Skip SVGs nested inside other SVGs (chart sub-elements)
      if (el.tagName === "svg" && el.parentElement && el.parentElement.closest("svg")) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1 || rect.width > 32 || rect.height > 32) continue;
      if (rect.width > 2 * rect.height || rect.height > 2 * rect.width) continue; // Wordmarks and dividers
      if (!isVisible(el) || ["absolute", "fixed"].includes(getComputedStyle(el).position)) continue;
      // Skip images that look like avatars (circular, square aspect ratio)
      if (el.tagName === "IMG") {
        const cs = getComputedStyle(el);
        const br = parseFloat(cs.borderRadius);
        if (br >= Math.min(rect.width, rect.height) / 2 - 1) continue;
      }

      // Use the nearest ancestor that actually groups multiple icons. A page-level
      // landmark is too broad: unrelated toolbars and cards may intentionally use
      // different icon sizes.
      // Compare like slots across sibling controls. A leading symbol and a
      // trailing chevron inside one control usually have different sizes.
      const wrapper = el.parentElement;
      const wrapped = wrapper.childElementCount === 1 && !hasDirectText(wrapper) &&
        wrapper.parentElement?.matches("button, a, [role=button]");
      const owner = wrapped ? wrapper.parentElement : wrapper;
      // Include bare text so "Label <svg>" and "<svg> Label" occupy different slots.
      const siblings = Array.from(owner.childNodes).filter((node) =>
        node.nodeType === Node.ELEMENT_NODE || (node.nodeType === Node.TEXT_NODE && node.textContent.trim())
      );
      const standalone = siblings.every((node) => node.matches?.("svg, img"));
      const context = standalone && siblings.length > 1 ? owner : owner.parentElement;
      const slot = context === owner ? "icons" :
        [owner.localName, owner.getAttribute("role"), siblings.indexOf(wrapped ? wrapper : el), siblings.length].join(":");

      icons.push({
        el, selector: getSelector(el),
        width: Math.round(rect.width), height: Math.round(rect.height),
        centerY: rect.top + rect.height / 2,
        context, slot, owner,
      });
    }

    if (icons.length < 2) return { inconsistentWithinContext: [], misaligned: [] };

    // Group by context, check consistency within each group
    const byContext = new Map();
    for (const icon of icons) {
      if (!icon.context || icon.context === document.body) continue;
      // Human-readable selectors are not unique, especially in utility CSS.
      getSelector(icon.context);
      const key = getUxlyId(icon.context) + ":" + icon.slot;
      if (!byContext.has(key)) byContext.set(key, []);
      byContext.get(key).push(icon);
    }

    const inconsistentWithinContext = [];
    for (const group of byContext.values()) {
      if (group.length < 2) continue;

      const sizeCounts = {};
      for (const icon of group) {
        const key = `${icon.width}x${icon.height}`;
        sizeCounts[key] = (sizeCounts[key] || 0) + 1;
      }
      const sorted = Object.entries(sizeCounts).sort((a, b) => b[1] - a[1]);
      if (sorted.length <= 1) continue;

      const dominant = sorted[0][0];
      const [domW, domH] = dominant.split("x").map(Number);

      for (const icon of group) {
        if (Math.abs(icon.width - domW) > 2 || Math.abs(icon.height - domH) > 2) {
          inconsistentWithinContext.push({
            selector: icon.selector, width: icon.width, height: icon.height,
            dominantSize: dominant, context: getSelector(icon.context),
          });
        }
      }
    }

    // Check icon-text vertical alignment (in interactive elements and flex rows)
    const misaligned = [];
    for (const icon of icons) {
      // Look for the nearest row container — button, link, or flex parent
      const parent = icon.owner;
      // Check if icon is in a flex row with text siblings
      const style = getComputedStyle(parent);
      const flex = style.display.includes("flex");
      if (!flex && !parent.matches("button, a, [role=button]")) continue;
      if (flex && style.flexDirection.startsWith("column")) continue;
      for (const child of parent.children) {
        if (!child.matches("span, p, label, div") || !isVisible(child)) continue;
        if (child.textContent.trim() && !child.contains(icon.el) && child !== icon.el) {
          // Only compare if this child is a text element (not another container with icons)
          if (child.querySelector("svg, img")) continue;
          const tRect = child.getBoundingClientRect();
          if (tRect.width < 1 || tRect.height < 1) continue;
          // A linked card can contain multiple rows, an illustration and badges.
          const textStyle = getComputedStyle(child);
          if (["absolute", "fixed"].includes(textStyle.position)) continue;
          if (tRect.height > 1.5 * (parseFloat(textStyle.lineHeight) || parseFloat(textStyle.fontSize) * 1.2)) continue;
          if (icon.centerY < tRect.top || icon.centerY > tRect.bottom) continue;
          const textCenterY = tRect.top + tRect.height / 2;
          const offset = Math.abs(icon.centerY - textCenterY);
          if (offset > 2) {
            misaligned.push({
              iconSelector: icon.selector,
              textSelector: getSelector(child),
              offset: Math.round(offset),
            });
          }
          break;
        }
      }
    }

    return { inconsistentWithinContext, misaligned };
  }

  // ─── Analysis: Repeated Component Consistency ─────────────

  function analyzeRepeatedComponents(elements) {
    const issues = [];
    const seenParents = new Set();

    function isSeparator(el) {
      if (el.matches("span") && !el.children.length && /^[^\p{L}\p{N}]+$/u.test(el.textContent.trim())) return true;
      const rect = el.getBoundingClientRect();
      return !el.textContent.trim() && el.children.length === 0 &&
        (rect.width <= 2 || rect.height <= 2);
    }

    function childrenOf(el) {
      if (el.matches("svg, pre, code")) return [];
      return Array.from(el.children).filter((child) => {
        if (child.matches(".section-label, #uxly-results")) return false;
        const style = getComputedStyle(child);
        if (!isVisible(child) || ["absolute", "fixed"].includes(style.position)) return false;
        return !isSeparator(child);
      });
    }

    function nodeKind(el) {
      const rect = el.getBoundingClientRect();
      const isNamedShape = el.matches("[class*='avatar'], [class*='circle']") &&
        Math.abs(rect.width - rect.height) <= 2;
      if (el.matches("svg, img") || isNamedShape) return "shape";
      return el.tagName.toLowerCase();
    }

    function structure(el) {
      return childrenOf(el).map(nodeKind).join(",");
    }

    function numeric(style, property) {
      const value = parseFloat(style[property]);
      return Number.isFinite(value) ? value : 0;
    }

    function range(values) {
      return Math.max(...values) - Math.min(...values);
    }

    // A segmented control rounds its four outer corners, never the seams.
    function sharesRoundedOutline(nodes, rects, styles) {
      if (!nodes.every(node => node.parentElement === nodes[0].parentElement &&
        node.matches("button, a[href], [role=button], [role=radio], [role=tab]"))) return false;
      const horizontal = range(rects.map(rect => rect.top)) <= 0.5;
      const [start, end, near, far] = horizontal
        ? ["left", "right", "top", "bottom"] : ["top", "bottom", "left", "right"];
      const order = rects.map((_, i) => i).sort((a, b) => rects[a][start] - rects[b][start]);
      const radius = styles[order[0]].borderTopLeftRadius;
      if (radius === "0px") return false;
      return order.every((index, i) => {
        const rect = rects[index];
        if (Math.abs(rect[near] - rects[0][near]) > 0.5 || Math.abs(rect[far] - rects[0][far]) > 0.5) return false;
        // Adjacent borders may overlap by one CSS pixel.
        if (i) {
          const gap = rect[start] - rects[order[i - 1]][end];
          if (gap < -1 || gap > 0) return false;
        }
        const leading = i === 0 ? radius : "0px";
        const trailing = i === order.length - 1 ? radius : "0px";
        const style = styles[index];
        return style.borderTopLeftRadius === leading && style.borderBottomRightRadius === trailing &&
          style.borderTopRightRadius === (horizontal ? trailing : leading) &&
          style.borderBottomLeftRadius === (horizontal ? leading : trailing);
      });
    }

    function describeDifferences(nodes, pathLabel, reasons) {
      if (nodes.length < 3) return;
      const styles = nodes.map((node) => getComputedStyle(node));
      const rects = nodes.map((node) => node.getBoundingClientRect());

      const shapeLike = rects.every((rect) =>
        Math.abs(rect.width - rect.height) <= 2 && Math.max(rect.width, rect.height) <= 160
      );
      // Wrapped text, variable list lengths and logo aspect ratios change the
      // rendered height without changing component styling. Check authored
      // dimensions before treating a height difference as style drift.
      if (shapeLike || nodes.every((node) =>
        !node.matches("svg, img") && node.computedStyleMap?.().get("height")?.unit === "px"
      )) {
        const heightRange = range(rects.map((rect) => rect.height));
        if (heightRange > 3) reasons.add(`${pathLabel} heights differ by ${Math.round(heightRange)}px`);
      }
      if (shapeLike) {
        const widthRange = range(rects.map((rect) => rect.width));
        if (widthRange > 3) reasons.add(`${pathLabel} widths differ by ${Math.round(widthRange)}px`);
      }

      for (const property of ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft"]) {
        const values = styles.map((style) => numeric(style, property));
        if (range(values) > 2 && !isEdgeSpacing(nodes, rects, property, values)) {
          reasons.add(`${pathLabel} ${property} values differ`);
        }
      }

      const fontSizes = styles.map((style) => numeric(style, "fontSize"));
      if (range(fontSizes) > 1) reasons.add(`${pathLabel} font sizes differ`);

      const fontWeights = new Set(styles.map((style) => style.fontWeight));
      if (fontWeights.size > 2) reasons.add(`${pathLabel} uses ${fontWeights.size} font weights`);

      if (styles.every((style) => /flex|grid/.test(style.display))) {
        const gaps = styles.map((style) => numeric(style, "gap"));
        if (range(gaps) > 2) reasons.add(`${pathLabel} gaps differ`);

        const alignments = new Set(styles.map((style) => style.alignItems));
        if (alignments.size > 1) reasons.add(`${pathLabel} alignment differs`);
      }

      const radii = new Set(styles.map((style) => style.borderRadius));
      if (radii.size > 1 && !sharesRoundedOutline(nodes, rects, styles)) {
        const numericRadii = styles.map((style) => numeric(style, "borderRadius"));
        if (range(numericRadii) > 2 || [...radii].some((value) => value.includes("%"))) {
          reasons.add(`${pathLabel} corner radii differ`);
        }
      }
    }

    function comparePeers(nodes, reasons, path = [], maxDepth = 2) {
      describeDifferences(nodes, path.length ? `child ${path.join(".")}` : "item", reasons);
      // Cells share layout, but their values can be different kinds of data
      // (e.g. checks, dashes and quantities). Inspect controls separately.
      if (path.length >= maxDepth || nodes[0].matches("td, th")) return;
      const children = nodes.map(childrenOf);
      if (children.some((row) => row.length !== children[0].length)) return;
      children[0].forEach((child, index) => {
        const peers = children.map((row) => row[index]);
        if (peers.every((peer) => nodeKind(peer) === nodeKind(child))) {
          comparePeers(peers, reasons, [...path, index], maxDepth);
        }
      });
    }

    for (const item of elements) {
      const parent = item.el;
      if (seenParents.has(parent)) continue;
      seenParents.add(parent);
      if (parent.matches("body, main, .main-content, .page-layout")) continue;
      if (parent.closest("svg, pre, code")) continue;

      const directChildren = childrenOf(parent);
      if (directChildren.length < 3 || directChildren.length > 20) continue;

      // Shared tag names alone do not make a heading, body and footer peers.
      const groups = new Map();
      for (const child of directChildren) {
        if (child.matches("svg, img")) continue; // Standalone graphics belong to the icon pass.
        const key = [nodeKind(child), child.getAttribute("role"), figurePart(child), structure(child)].join(":");
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(child);
      }
      for (const group of groups.values()) {
        if (group.length < 3) continue;
        const reasons = new Set();
        comparePeers(group, reasons);

        if (reasons.size > 0) {
          issues.push({
            parentSelector: getSelector(parent),
            itemCount: group.length,
            reasons: [...reasons],
          });
        }
      }
    }

    return issues;
  }

  function analyzeBreadcrumbConsistency() {
    const issues = [];
    for (const [nav, node] of page.byElement) {
      if (node.type !== "navigation") continue;
      const links = Array.from(nav.children).filter((child) => child.tagName === "A");
      if (links.length < 3) continue;

      const linkSizes = new Set(links.map((link) => getComputedStyle(link).fontSize));
      const linkWeights = new Set(links.map((link) => getComputedStyle(link).fontWeight));
      const separators = Array.from(nav.children).filter((child, index, all) =>
        child.tagName !== "A" && index > 0 && index < all.length - 1
      );
      const separatorGlyphs = new Set(separators.map((separator) => separator.textContent.trim()));
      const separatorMargins = new Set(separators.map((separator) => {
        const style = getComputedStyle(separator);
        return `${style.marginLeft}/${style.marginRight}`;
      }));

      const reasons = [];
      if (linkSizes.size > 1) reasons.push("link font sizes differ");
      if (linkWeights.size > 2) reasons.push("link font weights differ");
      if (separatorGlyphs.size > 1) reasons.push("separator glyphs differ");
      if (separatorMargins.size > 1) reasons.push("separator spacing differs");
      if (reasons.length > 0) {
        issues.push({ selector: getSelector(nav), reasons });
      }
    }
    return issues;
  }

  // ─── Analysis: Nested Scrolling ───────────────────────────

  function analyzeNestedScrolling(elements) {
    // overflow-x:hidden can compute to overflow-y:auto without any scroll range.
    const scrollable = new Map();
    const allowsScroll = value => value === "auto" || value === "scroll";
    for (const item of elements) {
      const x = allowsScroll(item.styles.overflowX) && item.scrollWidth > item.clientWidth;
      const y = allowsScroll(item.styles.overflowY) && item.scrollHeight > item.clientHeight;
      if (x || y) scrollable.set(item.el, { x, y, selector: item.selector });
    }

    const issues = [];
    for (const [el, item] of scrollable) {
      let ancestor = el.parentElement;
      while (ancestor && ancestor !== document.body && ancestor !== document.documentElement) {
        const outer = scrollable.get(ancestor);
        if (outer && ((item.x && outer.x) || (item.y && outer.y))) {
          issues.push({
            innerSelector: item.selector,
            outerSelector: outer.selector,
          });
          break;
        }
        ancestor = ancestor.parentElement;
      }
    }
    return issues;
  }

  // ─── Analysis: Cramped Padding ──────────────────────────

  const paddingSides = ["top", "right", "bottom", "left"];
  const captureWidth = visualViewport?.width || innerWidth;
  const captureHeight = visualViewport?.height || innerHeight;
  const inCapture = r => r.bottom > 0 && r.right > 0 && r.top < captureHeight && r.left < captureWidth;
  // The ink gap includes whitespace within the typeface and line box.
  const minInkGap = fontSize => Math.max(8, fontSize * 0.5);
  const edgeGap = (rect, side, edge) => side === "left" || side === "top" ? rect[side] - edge : edge - rect[side];

  // A highlighted value can wrap and occupy the entire width of a table
  // column. A flex layout can also give it a block box. Keep checking
  // standalone examples and the surrounding panel.
  function isTableToken({ el, styles }) {
    return /\b(monospace|mono|menlo|consolas|courier)\b/i.test(styles.fontFamily) &&
      !!el.closest('td,th,[role="cell"],[role="gridcell"]') && !el.closest("pre") && !el.querySelector("pre");
  }

  // Layout fallback for offscreen content and runs without glyph masks.
  function analyzeCrampedPadding(elements) {
    const issues = [];
    const visible = new Set(elements.map(item => item.el));
    for (const item of elements) {
      // Only check elements with visible boundaries (border or non-transparent bg)
      const s = item.styles;
      const hasBorder = s.borderTopWidth && parseFloat(s.borderTopWidth) > 0 && s.borderTopStyle !== "none";
      const hasBg = !isTransparent(s.backgroundColor);
      if (!hasBorder && !hasBg) continue;

      // Flex banners commonly wrap their text in a span. Treat a direct textual
      // child as content too, while avoiding deep card/layout wrappers.
      const textChildren = Array.from(item.el.children).filter((child) =>
        visible.has(child) && !["BUTTON", "A", "INPUT", "SELECT", "TEXTAREA", "SVG"].includes(child.tagName) &&
        hasDirectText(child)
      );
      if (!hasDirectText(item.el) && !textChildren.length) continue;
      // Skip tiny elements, inline tags, and form controls
      if (item.rect.width < 60 || item.rect.height < 20) continue;
      // Inline snippets and highlighted source lines use the surrounding
      // line box. Keep checking the padding of the block that contains them.
      if ((item.tag === "code" && s.display.startsWith("inline")) || item.el.matches("pre code *") ||
          isTableToken(item)) continue;
      if (["span", "a", "button", "input", "select", "textarea", "label", "th", "td", "li", "table", "nav"].includes(item.tag)) continue;
      // Skip flex/grid containers whose children are interactive elements with their own padding (toolbars, nav bars)
      if (s.display === "flex" || s.display === "inline-flex" || s.display === "grid") {
        const children = Array.from(item.el.children);
        const allInteractive = children.length > 0 && children.every(c =>
          ["A", "BUTTON", "INPUT", "SELECT"].includes(c.tagName) || c.getAttribute("role") === "button"
        );
        if (allInteractive) continue;
      }

      // Skip flex-centered containers — content is visually centered regardless of padding
      if (s.display === "flex" || s.display === "inline-flex") {
        const cs = getComputedStyle(item.el);
        if (cs.alignItems === "center" && cs.justifyContent === "center") continue;
      }

      const pt = parseFloat(s.paddingTop) || 0;
      const pr = parseFloat(s.paddingRight) || 0;
      const pb = parseFloat(s.paddingBottom) || 0;
      const pl = parseFloat(s.paddingLeft) || 0;
      const fontSize = textChildren.length
        ? parseFloat(getComputedStyle(textChildren[0]).fontSize) || 14
        : parseFloat(s.fontSize) || 14;

      // Padding should be at least ~50% of font size on all sides for comfortable reading
      const minPadding = Math.max(6, fontSize * 0.5);
      if ([pt, pr, pb, pl].filter(p => p < minPadding).length < 2) continue;

      // Alignment, child margins and inner wrappers can leave ample space
      // even with zero CSS padding. Check the rendered text against each edge.
      const box = item.el.getBoundingClientRect();
      const cs = getComputedStyle(item.el);
      if (!hasBorder && cs.backgroundClip === "text") continue;
      if (!hasBorder && cs.backgroundImage === "none" && s.boxShadow === "none") {
        // A solid fill matching its surroundings creates no visible panel edge.
        const outer = getEffectiveBackgroundColor(item.el.parentElement);
        const inner = parseColor(s.backgroundColor);
        if (outer && inner && colorDistance(outer, inner) === 0) continue;
      }
      const rects = [item.el, ...textChildren].flatMap(directTextRects);
      const cramped = [];
      function checkSide(side, padding, border, distance) {
        const limit = minPadding + parseFloat(border);
        if (padding < minPadding && rects.some(r => distance(r) < limit)) {
          cramped.push(`${side}:${Math.round(padding)}px`);
        }
      }
      checkSide("top", pt, cs.borderTopWidth, r => r.top - box.top);
      checkSide("right", pr, cs.borderRightWidth, r => box.right - r.right);
      checkSide("bottom", pb, cs.borderBottomWidth, r => box.bottom - r.bottom);
      checkSide("left", pl, cs.borderLeftWidth, r => r.left - box.left);

      if (cramped.length >= 2) {
        issues.push({
          selector: item.selector, uxlyId: getUxlyId(item.el), rect: item.rect, source: "layout",
          textInViewport: rects.some(inCapture),
          padding: `${Math.round(pt)} ${Math.round(pr)} ${Math.round(pb)} ${Math.round(pl)}`,
          fontSize: Math.round(fontSize),
          crampedSides: cramped,
          minRecommended: Math.round(minPadding),
        });
      }
    }
    return issues;
  }

  // Find the inner edge of a border or a change of fill. A majority of
  // samples must agree, allowing for rounded corners and overlapping text.
  function paintedEdges(frame, normal, clean, sx, sy) {
    const { width, height } = clean.canvas;
    const { rect, item } = frame;
    const style = item && getComputedStyle(item.el);
    const transition = (pixels, i, j) => Math.max(Math.abs(pixels[i] - pixels[j]),
      Math.abs(pixels[i+1] - pixels[j+1]), Math.abs(pixels[i+2] - pixels[j+2])) >= 6;
    const edges = [];
    for (const side of paddingSides) {
      const vertical = side === "left" || side === "right";
      const scale = vertical ? sx : sy;
      const inset = style ? parseFloat(style.getPropertyValue("border-" + side + "-width")) : 0;
      const start = side === "left" || side === "top";
      const expected = Math.round((rect[side] + (start ? inset : -inset)) * scale);
      const from = Math.max(0, vertical ? rect.top * sy : rect.left * sx);
      const to = Math.min(vertical ? height : width, vertical ? rect.bottom * sy : rect.right * sx);
      // Flood-filled regions use a coarser grid than layout rectangles.
      const radius = Math.ceil((item ? 1 : 3) * scale);
      let best = 0, position;
      for (let d = 0; d <= radius; d++) {
        for (const edge of d ? [expected - d, expected + d] : [expected]) {
          if (edge < 1 || edge >= (vertical ? width : height)) continue;
          let hits = 0;
          for (let k = 1; k <= 9; k++) {
            const pos = Math.floor(from + (to - from) * k / 10);
            const i = 4 * (vertical ? pos * width + edge : edge * width + pos);
            const j = i - (vertical ? 4 : 4 * width);
            // currentColor borders can vanish when text is made transparent.
            if (transition(normal.pixels, i, j) && (inset || transition(clean.pixels, i, j))) hits++;
          }
          if (hits > best && hits >= 5) {
            position = edge / scale;
            best = hits;
          }
        }
        if (best === 9) break;
      }
      if (best) edges.push([side, position]);
    }
    return edges;
  }

  // Only ink visible in the original capture counts. A mask alone also
  // contains transparent text and can change when a background animates.
  function visibleInk(line, normal, clean, black, white, sx, sy) {
    const { width, height } = clean.canvas;
    const x0 = Math.max(0, Math.floor(line.left * sx)), x1 = Math.min(width, Math.ceil(line.right * sx));
    const y0 = Math.max(0, Math.floor(line.top * sy)), y1 = Math.min(height, Math.ceil(line.bottom * sy));
    let left = x1, right = x0, top = y1, bottom = y0, count = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * width + x) * 4;
        if (white.pixels[i] - black.pixels[i] < 48 || white.pixels[i+1] - black.pixels[i+1] < 48 ||
            white.pixels[i+2] - black.pixels[i+2] < 48) continue;
        if (Math.max(Math.abs(normal.pixels[i] - clean.pixels[i]),
            Math.abs(normal.pixels[i+1] - clean.pixels[i+1]),
            Math.abs(normal.pixels[i+2] - clean.pixels[i+2])) < 12) continue;
        count++;
        left = Math.min(left, x); right = Math.max(right, x + 1);
        top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
      }
    }
    return count >= 4 ? { left: left / sx, right: right / sx, top: top / sy, bottom: bottom / sy } : null;
  }

  function measurePaintedPadding(elements, panels, normal, clean, black, white, stable) {
    const sx = clean.canvas.width / captureWidth, sy = clean.canvas.height / captureHeight;
    const issues = [];
    const frames = [];
    const text = [];
    const controls = 'button,a,input,select,textarea,label,[role=button],[role=link],pre code *,[contenteditable=true]';
    for (const item of elements) {
      const { el, styles: s, rect } = item;
      if (!inCapture(rect) || !el.isConnected || el.closest(controls)) continue;
      if (hasDirectText(el) && !el.closest('[inert], [aria-hidden="true"]') && stable(el)) text.push(item);
      if (rect.width < 60 || rect.height < 20 || s.display === "inline" || s.display.startsWith("table")) continue;
      // A tiny status chip can be intentionally snug on both sides.
      // Class names and inline/block layout vary across component libraries.
      const em = parseFloat(s.fontSize);
      if ((rect.height <= 2 * em && rect.width <= 10 * em) || isTableToken(item)) continue;
      if (isTransparent(s.backgroundColor) && !parseFloat(s.borderTopWidth) &&
          !parseFloat(s.borderBottomWidth) && s.boxShadow === "none") {
        const style = getComputedStyle(el);
        if (style.backgroundImage === "none" && !parseFloat(style.borderLeftWidth) &&
            !parseFloat(style.borderRightWidth) && style.outlineStyle === "none" &&
            getComputedStyle(el, "::before").content === "none" &&
            getComputedStyle(el, "::after").content === "none") continue;
      }
      frames.push({ item, rect });
    }
    for (const rect of panels) {
      if (!frames.some(f => paddingSides.every(side => Math.abs(f.rect[side] - rect[side]) <= 4))) {
        frames.push({ rect });
      }
    }
    if (!frames.length) return issues;
    frames.sort((a, b) => rectArea(a.rect) - rectArea(b.rect));
    // Text may belong to another layer. Match the smallest visible surface
    // at its coordinates, regardless of wrapper depth or DOM ownership.
    for (const item of text) {
      const fontSize = parseFloat(item.styles.fontSize);
      const limit = minInkGap(fontSize);
      for (const line of directTextRects(item.el)) {
        if (!inCapture(line) || line.width < 2 || line.height < 2) continue;
        // A tight line-height can put the text range outside a card even
        // when all its ink is inside. Only the ink must fit the frame.
        let ink;
        const frame = frames.find(f => {
          if (line.right <= f.rect.left || line.left >= f.rect.right ||
              line.bottom <= f.rect.top || line.top >= f.rect.bottom) return false;
          f.edges ??= paintedEdges(f, normal, clean, sx, sy);
          if (f.edges.length < 2 || !f.edges.some(([side, edge]) => edgeGap(line, side, edge) < limit)) return false;
          if (ink === undefined) ink = visibleInk(line, normal, clean, black, white, sx, sy);
          return ink && rectContains(f.rect, ink);
        });
        if (!frame) continue;
        for (const [side, edge] of frame.edges) {
          const gap = edgeGap(ink, side, edge);
          if (gap < -1 || gap >= limit) continue;
          frame.tight ??= {};
          if (!frame.tight[side] || frame.tight[side].gap > gap) {
            frame.tight[side] = { gap: Math.max(0, gap), fontSize };
          }
        }
      }
    }
    for (const { item, rect, tight } of frames) {
      if (!tight || Object.keys(tight).length < 2) continue;
      const fontSize = Math.max(...Object.values(tight).map(t => t.fontSize));
      const gaps = Object.fromEntries(Object.entries(tight).map(([s, t]) => [s, Math.round(t.gap * 10) / 10]));
      const s = item?.styles;
      issues.push({
        source: "masked-pixel", selector: item?.selector ?? "painted panel", rect,
        ...(item && { uxlyId: getUxlyId(item.el),
          padding: [s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft].map(parseFloat).join(" ") }),
        fontSize, minRecommended: Math.ceil(minInkGap(fontSize)), gaps,
        crampedSides: Object.entries(gaps).map(([side, gap]) => side + ":" + gap + "px"),
      });
    }
    return issues;
  }

  // ─── Analysis: Form Labels ────────────────────────────────

  function hasLabelContent(node) {
    return node?.textContent.trim() || node?.getAttribute("aria-label")?.trim() ||
      node?.alt?.trim() || node?.querySelector("img[alt]")?.alt.trim();
  }

  function hasExplicitName(el) {
    return el.getAttribute("aria-label")?.trim() || el.getAttribute("title")?.trim() ||
      el.getAttribute("aria-labelledby")?.split(/\s+/).some(id => id && hasLabelContent(document.getElementById(id)));
  }

  function analyzeFormLabels(elements) {
    const inputs = elements.filter((item) => {
      if (!["input", "select", "textarea"].includes(item.tag)) return false;
      if (item.el.closest("[inert]") || (item.el.tabIndex < 0 && item.el.closest('[aria-hidden="true"]'))) return false;
      const type = item.el.type;
      if (type === "hidden" || type === "submit" || type === "button") return false;
      return true;
    });

    const issues = [];
    for (const item of inputs) {
      const el = item.el;
      if (Array.from(el.labels || []).some(hasLabelContent)) continue;
      if (el.type === "image" && el.alt?.trim()) continue;
      if (hasExplicitName(el)) continue;

      issues.push({
        selector: item.selector, tag: item.tag, uxlyId: getUxlyId(el),
        type: el.type || item.tag,
      });
    }
    return issues;
  }

  // ─── Analysis: Nested Panels ─────────────────────────────

  function componentName(node) {
    return node.name || node.visualType + " at (" + node.rect.left + ", " + node.rect.top + ")";
  }

  function analyzeNestedPanels(candidates) {
    const issues = [];
    // Count distinct visible frames. A layout grid, a shared background or a
    // nearly coincident layer adds no second frame to the user's view.
    const framed = n => n.rect.width >= 50 && n.rect.height >= 50 && (n.surface.border || n.surface.shadow);
    const frames = new Set(candidates.filter(framed));
    for (const inner of frames) {
      let outer = page.byId.get(inner.parentId);
      while (outer && !frames.has(outer)) outer = page.byId.get(outer.parentId);
      if (!outer || !rectContains(outer.rect, inner.rect)) continue;
      if (outer.rect.width > innerWidth * 0.9 && outer.rect.height > innerHeight * 0.8) continue;
      if (rectArea(inner.rect) >= rectArea(outer.rect) * 0.85) continue;
      const peers = outer.childIds.map(id => page.byId.get(id)).filter(n => frames.has(n));
      if (peers.length > 1 && peers.some(n => n !== inner &&
          (Math.abs(n.rect.left - inner.rect.left) < 3 || Math.abs(n.rect.top - inner.rect.top) < 3))) continue;
      issues.push({
        uxlyId: inner.id, componentId: inner.id,
        innerSelector: inner.selector, outerSelector: outer.selector,
        innerName: componentName(inner), outerName: componentName(outer),
        innerSize: inner.rect.width + "x" + inner.rect.height,
        outerSize: outer.rect.width + "x" + outer.rect.height,
      });
    }
    return issues;
  }

  // ─── Analysis: Adjacent Panels ──────────────────────────────

  function analyzeAdjacentPanels(candidates) {
    const framed = candidates.filter(n => n.rect.width >= 80 && (n.surface.border || n.surface.shadow));
    const issues = [];
    for (const siblings of Map.groupBy(framed, n => n.parentId).values()) {
      siblings.sort((a, b) => a.rect.top - b.rect.top);
      for (let i = 0; i < siblings.length; i++) {
        const a = siblings[i];
        for (let j = i + 1; j < siblings.length; j++) {
          const b = siblings[j], gap = b.rect.top - a.rect.bottom;
          if (gap >= 4) break;
          if (gap < 0 || Math.min(a.rect.right, b.rect.right) <= Math.max(a.rect.left, b.rect.left)) continue;
          // A shared divider between flush rows is not a pair of panel borders.
          if (!gap && !a.surface.bottomBorder && !a.surface.shadow && !b.surface.shadow) continue;
          issues.push({ uxlyId: a.id, componentId: a.id, selectorA: a.selector, selectorB: b.selector,
            nameA: componentName(a), nameB: componentName(b), gap });
        }
      }
    }
    return issues;
  }

  // ─── Analysis: Rounded Border Sprawl ───────────────────────

  function analyzeRoundedBorderSprawl(elements) {
    // Collect distinct border-radius values on "panel-like" elements (>= 80px on any side)
    const panelRadii = {}; // radius value → count
    const MIN_PANEL_SIZE = 80;

    for (const item of elements) {
      const br = item.surface.radius;
      if (!br || br === "0px") continue;
      // Only care about sizable containers
      if (item.rect.width < MIN_PANEL_SIZE || item.rect.height < MIN_PANEL_SIZE) continue;

      // Parse the radius — normalize pill values
      let normalized = br;
      const parsed = parseFloat(br);
      if (parsed >= 100) normalized = "pill";

      if (!panelRadii[normalized]) panelRadii[normalized] = 0;
      panelRadii[normalized]++;
    }

    const distinctValues = Object.keys(panelRadii);
    const totalRounded = Object.values(panelRadii).reduce((a, b) => a + b, 0);

    return {
      distinctRadii: distinctValues,
      radiusCounts: panelRadii,
      totalRoundedPanels: totalRounded,
      tooManyVariants: distinctValues.length > 4,
      overuse: totalRounded > 20,
    };
  }

  // ─── Color Palette Analysis (OKLCH color wheel) ─────────────

  // Inline OKLCH conversion from palette library
  function srgbToLinear(c) {
    c /= 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }
  function linearToSrgb(c) {
    c = Math.max(0, Math.min(1, c));
    return (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055) * 255;
  }
  function rgbToOklch(r, g, b) {
    const lr = srgbToLinear(r), lg = srgbToLinear(g), lb = srgbToLinear(b);
    const l = 0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb;
    const m = 0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb;
    const s = 0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb;
    const l_ = Math.cbrt(l), m_ = Math.cbrt(m), s_ = Math.cbrt(s);
    const L = 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_;
    const A = 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_;
    const B = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_;
    const C = Math.sqrt(A * A + B * B);
    let H = Math.atan2(B, A) * 180 / Math.PI;
    if (H < 0) H += 360;
    return [L, C, H];
  }
  function oklchToRgb(L, C, H) {
    const hRad = H * Math.PI / 180;
    const A = C * Math.cos(hRad), B_ = C * Math.sin(hRad);
    const l_ = L + 0.3963377774 * A + 0.2158037573 * B_;
    const m_ = L - 0.1055613458 * A - 0.0638541728 * B_;
    const s_ = L - 0.0894841775 * A - 1.2914855480 * B_;
    const l = l_ ** 3, m = m_ ** 3, s = s_ ** 3;
    const lr = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
    const lg = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
    const lb = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;
    return [Math.round(linearToSrgb(lr)), Math.round(linearToSrgb(lg)), Math.round(linearToSrgb(lb))];
  }
  function rgbToHex(r, g, b) {
    const cl = v => Math.max(0, Math.min(255, Math.round(v)));
    return "#" + [r, g, b].map(v => cl(v).toString(16).padStart(2, "0")).join("");
  }
  function normHue(h) { return ((h % 360) + 360) % 360; }
  function hueDist(a, b) { const d = Math.abs(normHue(a) - normHue(b)); return Math.min(d, 360 - d); }

  // Color wheel strategy templates (from palette library)
  function strategyHues(anchor, count, strategy) {
    const norm = h => ((h % 360) + 360) % 360;
    const fromKey = (anch, n, keys) => {
      const h = keys.slice(0, n).map(a => norm(anch + a));
      const step = 360 / n;
      for (let i = h.length; i < n; i++) h.push(norm(anch + i * step));
      return h;
    };
    switch (strategy) {
      case "monochromatic": return Array(count).fill(anchor);
      case "complementary": return fromKey(anchor, count, [0, 180]);
      case "split-complementary": return fromKey(anchor, count, [0, 150, 210]);
      case "triadic": return fromKey(anchor, count, [0, 120, 240]);
      case "tetradic": return fromKey(anchor, count, [0, 90, 180, 270]);
      case "analogous": {
        const h = [anchor];
        for (let i = 1; h.length < count; i++) {
          h.push(norm(anchor + i * 30));
          if (h.length < count) h.push(norm(anchor - i * 30));
        }
        return h;
      }
      default: // evenly-spaced
        return Array.from({ length: count }, (_, i) => norm(anchor + i * (360 / count)));
    }
  }

  const STRATEGY_NAMES = ["monochromatic", "evenly-spaced", "analogous", "complementary", "split-complementary", "triadic", "tetradic"];

  // Shade generation (from palette library — Tailwind-scale using OKLCH)
  const SHADE_LEVELS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
  const LIGHTER_T = { 50: 0.92, 100: 0.80, 200: 0.62, 300: 0.42, 400: 0.18 };
  const DARKER_T  = { 600: 0.18, 700: 0.38, 800: 0.56, 900: 0.76, 950: 0.92 };
  const LIGHT_END = 0.98, DARK_END = 0.10;

  function generateShades(baseL, baseC, baseH) {
    return SHADE_LEVELS.map(shade => {
      if (shade === 500) return { shade, L: baseL, C: baseC, H: baseH };
      let L, cScale;
      if (shade < 500) {
        const t = LIGHTER_T[shade];
        L = baseL + (LIGHT_END - baseL) * t;
        cScale = 1 - t * 0.95;
      } else {
        const t = DARKER_T[shade];
        L = baseL - (baseL - DARK_END) * t;
        cScale = 1 - t * 0.65;
      }
      return { shade, L, C: baseC * Math.max(0, cScale), H: baseH };
    });
  }

  function shadeToHex(s) { return rgbToHex(...oklchToRgb(s.L, s.C, s.H)); }

  // Find the shade that would give sufficient contrast against a background
  function findContrastingShade(shades, bgRgb, requiredRatio) {
    const bgLum = relativeLuminance(bgRgb);
    // Find the shade closest to mid-range that just barely meets the contrast requirement
    // This gives the most natural suggestion (not jumping to near-black/white)
    const isLightBg = bgLum > 0.18;

    // Sort by shade level: for light bg, try from mid-dark outward (600→700→800→900→950)
    // For dark bg, try from mid-light outward (400→300→200→100→50)
    const passing = [];
    for (const s of shades) {
      const rgb = oklchToRgb(s.L, s.C, s.H);
      const fgLum = relativeLuminance({ r: rgb[0], g: rgb[1], b: rgb[2] });
      const ratio = contrastRatio(fgLum, bgLum);
      if (ratio >= requiredRatio) {
        passing.push({ shade: s.shade, hex: rgbToHex(...rgb), ratio: Math.round(ratio * 100) / 100 });
      }
    }

    if (passing.length === 0) return null;

    // Pick the shade closest to 500 (the base) among those that pass
    // This ensures we suggest the most "colorful" viable shade rather than near-black/white
    passing.sort((a, b) => Math.abs(a.shade - 500) - Math.abs(b.shade - 500));
    return passing[0];
  }

  function analyzePalette(elements) {
    // 1. Collect CSS custom properties that look like color tokens
    const COLOR_VAR_PATTERN = /primary|secondary|accent|tertiary|neutral|brand|surface|background|foreground|muted|destructive|success|warning|info|danger|error|[-_]bg[-_]|[-_]bg$|^--bg[-_]|^--bg$/i;
    const cssVars = {};

    // Also check :root computed style
    // The body inherits root tokens and resolves theme overrides and aliases.
    // Reading every rule mixes inactive themes and component-local variables.
    const activeStyle = getComputedStyle(document.body);
    for (const name of activeStyle) {
      if (name.startsWith("--") && COLOR_VAR_PATTERN.test(name)) {
        const val = activeStyle.getPropertyValue(name).trim();
        if (val) cssVars[name] = val;
      }
    }

    // 2. Parse collected color values to RGB
    function parseColorToRgb(val) {
      // hex
      if (val.startsWith("#")) {
        let hex = val.slice(1);
        if (hex.length === 3) hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
        if (hex.length === 6) {
          return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
        }
      }
      // rgb()/rgba()
      const rgbMatch = val.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
      if (rgbMatch) return [+rgbMatch[1], +rgbMatch[2], +rgbMatch[3]];
      // hsl()/hsla() — use browser to resolve
      const hslMatch = val.match(/hsla?\(/);
      if (hslMatch) {
        const tmp = document.createElement("div");
        tmp.style.color = val;
        document.body.appendChild(tmp);
        const computed = getComputedStyle(tmp).color;
        document.body.removeChild(tmp);
        const m = computed.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
        if (m) return [+m[1], +m[2], +m[3]];
      }
      // oklch() — use browser
      if (val.includes("oklch")) {
        const tmp = document.createElement("div");
        tmp.style.color = val;
        document.body.appendChild(tmp);
        const computed = getComputedStyle(tmp).color;
        document.body.removeChild(tmp);
        const m = computed.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
        if (m) return [+m[1], +m[2], +m[3]];
      }
      // Space-separated values (Tailwind/shadcn format: "220 14% 96%") — treat as HSL
      const spaceMatch = val.match(/^(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)%?\s+(\d+(?:\.\d+)?)%?$/);
      if (spaceMatch) {
        const tmp = document.createElement("div");
        tmp.style.color = `hsl(${spaceMatch[1]}, ${spaceMatch[2]}%, ${spaceMatch[3]}%)`;
        document.body.appendChild(tmp);
        const computed = getComputedStyle(tmp).color;
        document.body.removeChild(tmp);
        const m = computed.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
        if (m) return [+m[1], +m[2], +m[3]];
      }
      return null;
    }

    // Build token list with parsed colors
    const tokens = [];
    for (const [name, val] of Object.entries(cssVars)) {
      const rgb = parseColorToRgb(val);
      if (!rgb) continue;
      const [L, C, H] = rgbToOklch(...rgb);
      tokens.push({ name, value: val, rgb, oklch: { L, C, H } });
    }

    // 3. Also collect prominent hardcoded colors from elements (background-color, color, border-color)
    // that are not from CSS variables
    const hardcodedHues = new Map(); // hue bucket → {rgb, count, oklch}
    const seenColors = new Set();
    for (const { el, styles: s } of elements) {
      for (const prop of ["backgroundColor", "color", "borderTopColor"]) {
        if (prop === "color" && !hasDirectText(el)) continue;
        if (prop === "borderTopColor" && !parseFloat(s.borderTopWidth)) continue;
        const val = s[prop];
        if (!val || val === "rgba(0, 0, 0, 0)") continue;
        const m = val.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
        if (!m) continue;
        const [r, g, b] = [+m[1], +m[2], +m[3]];
        const key = `${r},${g},${b}`;
        if (seenColors.has(key)) { // already counted
          const bucket = Math.round(rgbToOklch(r, g, b)[2] / 10) * 10;
          if (hardcodedHues.has(bucket)) hardcodedHues.get(bucket).count++;
          continue;
        }
        seenColors.add(key);
        const [L, C, H] = rgbToOklch(r, g, b);
        // Skip near-achromatic colors (grays, blacks, whites)
        if (C < 0.03) continue;
        // Skip very light (near-white) and very dark (near-black)
        if (L > 0.95 || L < 0.1) continue;

        const bucket = Math.round(H / 10) * 10;
        if (!hardcodedHues.has(bucket)) {
          hardcodedHues.set(bucket, { rgb: [r, g, b], oklch: { L, C, H }, count: 1 });
        } else {
          hardcodedHues.get(bucket).count++;
        }
      }
    }

    // 4. Determine the main palette hues
    // From tokens: group by semantic role
    const tokensByRole = {};
    for (const t of tokens) {
      // Skip achromatic tokens
      if (t.oklch.C < 0.03) continue;
      // Extract role from name: --color-primary-500 → "primary"
      const roleMatch = t.name.match(/(primary|secondary|tertiary|accent|brand|neutral|destructive|success|warning|info|danger|error)/i);
      const role = roleMatch ? roleMatch[1].toLowerCase() : "other";
      if (!tokensByRole[role]) tokensByRole[role] = [];
      tokensByRole[role].push(t);
    }

    // Find the "base" hue for each role (the shade-500 or the most common hue)
    const roleHues = [];
    for (const [role, toks] of Object.entries(tokensByRole)) {
      if (role === "other" || role === "neutral") continue;
      // Prefer -500 shade or base variant
      const base = toks.find(t => t.name.match(/[-_](500|base|DEFAULT)$/i)) || toks[0];
      roleHues.push({ role, hue: base.oklch.H, L: base.oklch.L, C: base.oklch.C, name: base.name, hex: rgbToHex(...base.rgb) });
    }

    // If no tokens found, use the top hardcoded hue clusters
    let paletteSource = "css-variables";
    let mainHues = roleHues.map(r => r.hue);

    if (mainHues.length < 2) {
      paletteSource = "hardcoded-colors";
      // Sort hue buckets by count, take top N
      const sorted = [...hardcodedHues.entries()]
        .sort((a, b) => b[1].count - a[1].count)
        .filter(([, v]) => v.count >= 2);
      // Merge adjacent buckets (within 20°)
      const merged = [];
      for (const [bucket, data] of sorted) {
        const existing = merged.find(m => hueDist(m.hue, bucket) < 20);
        if (existing) {
          existing.count += data.count;
        } else {
          merged.push({ hue: bucket, count: data.count, oklch: data.oklch, rgb: data.rgb });
        }
      }
      merged.sort((a, b) => b.count - a.count);
      const topN = merged.slice(0, Math.min(6, merged.length));
      mainHues = topN.map(m => m.hue);
      // Build roleHues from hardcoded clusters
      const names = ["primary", "secondary", "tertiary", "accent", "neutral"];
      roleHues.length = 0;
      topN.forEach((m, i) => {
        roleHues.push({
          role: names[i] || `accent-${i - 3}`,
          hue: m.hue, L: m.oklch.L, C: m.oklch.C,
          hex: rgbToHex(...m.rgb), count: m.count,
        });
      });
    }

    if (mainHues.length < 2) {
      return { tokens, roleHues, paletteSource, strategy: null, score: null, suggestions: [], mainColorCount: mainHues.length, shadeScales: {},
        surfaceLayers: analyzeSurfaceLayers(cssVars, parseColorToRgb) };
    }

    // 5. Find the best-matching color wheel strategy
    // Exclude semantic roles from harmony scoring — their hues are dictated by convention
    // Semantic roles whose hue is chosen for meaning (red=error, green=success, etc.)
    // These should not be adjusted to fit a color wheel strategy.
    const SEMANTIC_HUE_ROLES = new Set(["error", "danger", "destructive", "success", "warning", "info"]);
    // Skip semantic colors — their hues are chosen for meaning, not aesthetics
    const harmonyRoles = roleHues.filter(entry => !SEMANTIC_HUE_ROLES.has(entry.role));
    const harmonyHues = harmonyRoles.map(entry => entry.hue);
    let bestStrategy = null;
    let bestCost = Infinity;
    let bestTemplate = null;

    for (const strat of STRATEGY_NAMES) {
      // Try every possible anchor (1° resolution)
      for (let anchor = 0; anchor < 360; anchor++) {
        const template = strategyHues(anchor, harmonyHues.length, strat);
        // Hungarian-style greedy matching: assign each input hue to nearest template slot
        const used = new Set();
        let cost = 0;
        const assignments = [];

        for (const inputH of harmonyHues) {
          let bestSlot = -1, bestDist = Infinity;
          for (let j = 0; j < template.length; j++) {
            if (used.has(j)) continue;
            const d = hueDist(inputH, template[j]);
            if (d < bestDist) { bestDist = d; bestSlot = j; }
          }
          used.add(bestSlot);
          cost += bestDist;
          assignments.push({ input: inputH, target: template[bestSlot], offset: bestDist });
        }

        if (cost < bestCost) {
          bestCost = cost;
          bestStrategy = strat;
          bestTemplate = assignments;
        }
      }
    }

    // 6. Compute alignment score and suggestions
    const avgOffset = harmonyHues.length ? bestCost / harmonyHues.length : 0;
    // Score: 100 = perfect alignment, 0 = 45°+ average offset
    const alignmentScore = Math.max(0, Math.round(100 - (avgOffset / 45) * 100));

    const suggestions = [];
    if (bestTemplate) {
      for (let i = 0; i < bestTemplate.length; i++) {
        const a = bestTemplate[i];
        if (a.offset > 8) {
          const role = harmonyRoles[i];
          // Compute the suggested color at the target hue
          const suggestedRgb = oklchToRgb(role.L, role.C, a.target);
          const suggestedHex = rgbToHex(...suggestedRgb);
          suggestions.push({
            role: role.role,
            currentHue: Math.round(a.input),
            targetHue: Math.round(a.target),
            offset: Math.round(a.offset),
            currentHex: role.hex,
            suggestedHex,
            name: role.name || null,
          });
        }
      }
    }

    // 7. Generate shade scales for each palette color
    const shadeScales = {};
    for (const rh of roleHues) {
      const shades = generateShades(rh.L, rh.C, rh.hue);
      shadeScales[rh.role] = shades.map(s => ({
        shade: s.shade,
        hex: shadeToHex(s),
        L: s.L, C: s.C, H: s.H,
      }));
    }

    // 8. Analyze surface/background color layers
    const surfaceLayers = analyzeSurfaceLayers(cssVars, parseColorToRgb);

    return {
      tokens,
      roleHues,
      paletteSource,
      mainColorCount: mainHues.length,
      bestStrategy,
      alignmentScore,
      avgOffset: Math.round(avgOffset),
      suggestions,
      shadeScales,
      surfaceLayers,
    };
  }

  // ─── Surface / Background Layer Analysis ──────────────────

  function analyzeSurfaceLayers(cssVars, parseColorToRgb) {
    // Patterns for background/surface CSS variables
    const BG_PATTERNS = [
      // Direct background names
      /^--(?:color-)?(?:bg|background)(?:[-_](.+))?$/i,
      // Surface names (Material/shadcn style)
      /^--(?:color-)?surface(?:[-_](.+))?$/i,
      // Paper (MUI style)
      /^--(?:color-)?paper(?:[-_](.+))?$/i,
      // Canvas
      /^--(?:color-)?canvas(?:[-_](.+))?$/i,
      // Muted backgrounds
      /^--(?:color-)?muted(?:[-_](.+))?$/i,
      // Card/popover backgrounds (shadcn)
      /^--(?:color-)?(?:card|popover|dialog|modal|overlay|dropdown)(?:[-_]?(?:bg|background))?$/i,
      // Base backgrounds
      /^--(?:color-)?base(?:[-_](.+))?$/i,
      // Elevated surfaces
      /^--(?:color-)?elevated(?:[-_](.+))?$/i,
      // Generic layering: --layer-0, --layer-1, etc.
      /^--(?:color-)?layer(?:[-_](.+))?$/i,
    ];

    // Collect all bg/surface tokens into a single unified group
    const allLayers = [];

    for (const [name, val] of Object.entries(cssVars)) {
      let matched = false;

      for (const pattern of BG_PATTERNS) {
        const m = name.match(pattern);
        if (m) {
          matched = true;
          break;
        }
      }
      if (!matched) continue;

      const rgb = parseColorToRgb(val);
      if (!rgb) continue;
      const [L, C, H] = rgbToOklch(...rgb);

      // Aliases for the same surface are one elevation, not a zero-size step.
      if (allLayers.some(layer => layer.hex === rgbToHex(...rgb))) continue;
      allLayers.push({
        name, rgb, oklch: { L, C, H },
        hex: rgbToHex(...rgb),
      });
    }

    // Also scan for hardcoded bg patterns on elements if no CSS vars found
    if (allLayers.length === 0) {
      const bgElements = document.querySelectorAll("[class*='bg-'], [class*='surface'], [class*='background']");
      const bgColors = new Map();
      for (const el of bgElements) {
        if (!isVisible(el)) continue;
        const s = getComputedStyle(el);
        const bg = s.backgroundColor;
        if (!bg || bg === "rgba(0, 0, 0, 0)") continue;
        const m = bg.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
        if (!m) continue;
        const hex = rgbToHex(+m[1], +m[2], +m[3]);
        bgColors.set(hex, (bgColors.get(hex) || 0) + 1);
      }
      if (bgColors.size >= 2) {
        let idx = 0;
        for (const [hex] of [...bgColors.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)) {
          const rgb = [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
          const [L, C, H] = rgbToOklch(...rgb);
          allLayers.push({
            name: `bg-${idx}`, rgb, oklch: { L, C, H }, hex,
          });
          idx++;
        }
      }
    }

    // Need at least 2 layers to analyze
    if (allLayers.length < 2) return [];

    // Sort all layers by actual lightness (brightest first → darkest last)
    allLayers.sort((a, b) => b.oklch.L - a.oklch.L);

    // Compute lightness steps between consecutive layers
    const lightnessValues = allLayers.map(l => l.oklch.L);
    const lightnessSteps = [];
    for (let i = 0; i < lightnessValues.length - 1; i++) {
      lightnessSteps.push(Math.abs(lightnessValues[i] - lightnessValues[i + 1]));
    }

    // Check step consistency (are the jumps between layers roughly even?)
    let stepConsistency = 1;
    if (lightnessSteps.length >= 2) {
      const avgStep = lightnessSteps.reduce((a, b) => a + b, 0) / lightnessSteps.length;
      if (avgStep > 0.005) {
        const maxDev = Math.max(...lightnessSteps.map(s => Math.abs(s - avgStep)));
        stepConsistency = Math.max(0, 1 - (maxDev / avgStep));
      }
    }

    // Check hue consistency (surface layers should stay on the same hue)
    const chromaValues = allLayers.map(l => l.oklch.C);
    const hasChroma = chromaValues.some(c => c > 0.005);
    let hueConsistent = true;
    if (hasChroma) {
      const hues = allLayers.filter(l => l.oklch.C > 0.005).map(l => l.oklch.H);
      if (hues.length >= 2) {
        const maxHueDist = Math.max(...hues.map((h, i) =>
          i === 0 ? 0 : hueDist(h, hues[0])
        ));
        hueConsistent = maxHueDist < 30;
      }
    }

    // Generate suggested even steps if consistency is poor
    const suggestedLayers = [];
    if (allLayers.length >= 2 && stepConsistency < 0.5) {
      const startL = Math.max(...lightnessValues);
      const endL = Math.min(...lightnessValues);
      const baseH = allLayers[0].oklch.H;
      const baseC = allLayers[0].oklch.C;
      const step = (startL - endL) / (allLayers.length - 1);
      for (let i = 0; i < allLayers.length; i++) {
        const L = startL - i * step;
        suggestedLayers.push({
          shade: allLayers[i].name,
          hex: rgbToHex(...oklchToRgb(L, baseC, baseH)),
          L: Math.round(L * 1000) / 1000,
        });
      }
    }

    return [{
      group: "surfaces",
      layers: allLayers.map(l => ({ name: l.name, hex: l.hex, L: Math.round(l.oklch.L * 1000) / 1000, C: Math.round(l.oklch.C * 1000) / 1000 })),
      lightnessSteps: lightnessSteps.map(s => Math.round(s * 1000) / 1000),
      stepConsistency: Math.round(stepConsistency * 100),
      hueConsistent,
      suggestedLayers,
    }];
  }

  function analyzeVisualHierarchy(elements) {
    const issues = [];
    const width = innerWidth, height = innerHeight;
    const visible = elements.filter(({ rect: r }) =>
      r.right > 0 && r.bottom > 0 && r.left < width && r.top < height);
    const byElement = new Map(visible.map(item => [item.el, item]));

    // Sample text and media footprints on a 16px grid. Count overlaps once
    // and leave empty space inside full-width text containers unoccupied.
    const columns = Math.max(1, Math.round(width / 16));
    const rows = Math.max(1, Math.round(height / 16));
    const occupied = new Uint8Array(columns * rows);
    function mark(rect) {
      const left = Math.max(0, Math.round(rect.left / 16));
      const right = Math.min(columns, Math.round(rect.right / 16));
      const bottom = Math.min(rows, Math.round(rect.bottom / 16));
      if (right <= left) return;
      for (let y = Math.max(0, Math.round(rect.top / 16)); y < bottom; y++) {
        occupied.fill(1, y * columns + left, y * columns + right);
      }
    }

    const images = [], headingRatios = [];
    const saturatedColors = new Set();
    let textBlocks = 0, indistinctHeadings = 0;
    for (const { el, tag, rect, styles } of visible) {
      if (hasDirectText(el)) {
        const rects = directTextRects(el).filter(r => r.width > 2 && r.height > 2 &&
          r.right > 0 && r.bottom > 0 && r.left < width && r.top < height);
        if (rects.length) {
          textBlocks++;
          rects.forEach(mark);
          const color = parseColor(styles.color);
          if (color && Math.max(color.r, color.g, color.b) - Math.min(color.r, color.g, color.b) >= 100) {
            saturatedColors.add(styles.color);
          }
        }
      }
      if (tag === "img" && el.naturalWidth) {
        mark(rect);
        const w = Math.min(width, rect.right) - Math.max(0, rect.left);
        const h = Math.min(height, rect.bottom) - Math.max(0, rect.top);
        // Exclude icons and structured data cells, including comparison tables.
        if (w >= 40 && h >= 40 && !el.closest('[role="grid"], [role="table"], table:has(th)')) {
          images.push({ area: w * h, column: Math.round(rect.left / 8) + "/" + Math.round(rect.width / 8) });
        }
      }

      // Compare a heading with its own paragraph. Weight, color, decoration
      // and spacing can establish hierarchy even when sizes match.
      if (!/^h[1-6]$/.test(tag) || el.childElementCount || !hasDirectText(el)) continue;
      const next = byElement.get(el.nextElementSibling);
      if (next?.tag !== "p" || !hasDirectText(next.el)) continue;
      const size = parseFloat(next.styles.fontSize);
      if (!size) continue;
      const ratio = parseFloat(styles.fontSize) / size;
      headingRatios.push(ratio);
      const gap = next.rect.top - rect.bottom;
      if (ratio > 1.05 || gap < 0 || gap > size / 2 || Math.abs(rect.left - next.rect.left) > 2) continue;
      const a = getComputedStyle(el), b = getComputedStyle(next.el);
      if (["fontWeight", "fontFamily", "fontStyle", "color", "backgroundColor", "textTransform",
        "textDecorationLine", "letterSpacing", "textAlign", "borderBottomWidth", "borderTopWidth"]
        .every(prop => a[prop] === b[prop])) indistinctHeadings++;
    }

    const columnsByImage = Map.groupBy(images, image => image.column);
    const largest = images.reduce((max, image) => Math.max(max, image.area), 0);
    const metrics = {
      textBlocks,
      saturatedTextColors: saturatedColors.size,
      imageCount: images.length,
      imagesPerMegapixel: Math.round(images.length * 1e6 / Math.max(1, width * height)),
      whitespacePercent: Math.round(100 * (1 - occupied.reduce((a, b) => a + b, 0) / occupied.length)),
      competingImages: images.filter(image => image.area >= largest / 4).length,
      alignedImagePercent: Math.round(100 * images.filter(image =>
        columnsByImage.get(image.column).length >= 2).length / Math.max(1, images.length)),
      headingPairs: headingRatios.length,
      medianHeadingToBodyRatio: Math.round(100 * median(headingRatios)) / 100,
      indistinctHeadings,
    };
    if (metrics.imagesPerMegapixel >= 18 && metrics.competingImages >= 12 && textBlocks >= 12 &&
        metrics.whitespacePercent < 55 && metrics.alignedImagePercent < 50) {
      issues.push({ category: "visual-clutter", severity: "warn",
        message: `${metrics.competingImages} images compete for attention alongside ${textBlocks} text blocks in the viewport. Only ${metrics.alignedImagePercent}% of images share a column and width. Group related items, align columns and leave space between groups.` });
    }
    if (indistinctHeadings >= 3 && indistinctHeadings >= headingRatios.length * 0.75) {
      issues.push({ category: "weak-heading-hierarchy", severity: "warn",
        message: `${indistinctHeadings} headings closely match the paragraphs beneath them in size, weight and styling, with little separation. Use stronger type or more space to distinguish sections.` });
    }
    return { metrics, issues };
  }

  function analyzeCrossedLabels(elements) {
    // Look for a reciprocal swap, not just a label far from its field.
    // Only use visible, hit-testable boxes in this viewport.
    function exposed({ el, rect: r }) {
      return r.height >= 10 && r.width >= 10 &&
        el.contains(document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2));
    }
    const fields = elements.filter(({ tag, el }) => tag === "select" || tag === "textarea" ||
      (tag === "input" && /^(text|search|email|password|url|tel|number)$/.test(el.type)));
    const labels = new Map(elements.filter(item => item.tag === "label" && item.el.htmlFor)
      .map(item => [item.el, item]));

    function placement(a, b) {
      const above = b.top - a.bottom;
      if (above >= -2 && above <= 16 && (Math.abs(a.left - b.left) <= 8 ||
          Math.abs(a.right - b.right) <= 8 || Math.abs(a.left + a.right - b.left - b.right) <= 16)) return "above";
      if (Math.abs(a.top + a.bottom - b.top - b.bottom) > 10) return null;
      if (b.left - a.right >= -2 && b.left - a.right <= 24) return "left";
      if (a.left - b.right >= -2 && a.left - b.right <= 24) return "right";
      return null;
    }

    const issues = [];
    for (const group of Map.groupBy(fields, field => field.el.form).values()) {
      // Bound pairwise comparisons and don't infer a match from a partial group.
      if (group.length < 2 || group.length > 128) continue;
      const swaps = new Map();
      for (const field of group) {
        const { el } = field;
        if (el.matches(":disabled, [aria-disabled=true]") || !exposed(field) || el.labels.length !== 1) continue;
        const label = labels.get(el.labels[0]);
        if (!label || !exposed(label) || !label.el.innerText.trim() || label.el.getClientRects().length !== 1) continue;
        const a = label.rect, b = field.rect;
        // A label touching its own control may simply follow it.
        const gap = Math.max(a.left - b.right, b.left - a.right, a.top - b.bottom, b.top - a.bottom);
        if (gap < 4) continue;
        const matches = group.filter(candidate => placement(a, candidate.rect));
        if (matches.length !== 1 || matches[0] === field) continue;
        const other = matches[0];
        const position = placement(a, other.rect);
        const peer = swaps.get(other);
        swaps.set(field, { other, position, label });
        if (peer?.other !== field || peer.position !== position) continue;
        const first = "#" + CSS.escape(other.el.id), second = "#" + CSS.escape(el.id);
        issues.push({ category: "crossed-labels", severity: "warn", selector: first, uxlyId: getUxlyId(other.el),
          position, pairs: [
            { target: first, labelRect: peer.label.rect, fieldRect: other.rect },
            { target: second, labelRect: label.rect, fieldRect: field.rect },
          ],
          message: `The labels for "${first}" and "${second}" each sit next to the other field. Check each label's "for" attribute and the visual order.` });
      }
    }
    return issues;
  }

  // A center-only probe misses buttons whose edges hit a different control.
  // Count a point only when the button itself is also in the browser's hit stack.
  function analyzePartialHits(elements) {
    const issues = [];
    const button = 'button, input[type=button], input[type=submit], input[type=reset], [role=button]';
    const control = button + ', a[href], [role=link], input, select, textarea';
    const grid = [0.1, 0.3, 0.5, 0.7, 0.9];
    const samples = grid.length ** 2;
    let tested = 0;

    function floating(el) {
      if (el.closest('dialog, [aria-modal=true], [popover], [role=menu], [role=listbox], [aria-roledescription=carousel]')) return true;
      for (let p = el; p && p !== document.body; p = p.parentElement) {
        const s = getComputedStyle(p);
        if (s.position === "sticky" || s.position === "fixed" ||
            (/(auto|scroll)/.test(s.overflowY) && p.scrollHeight > p.clientHeight) ||
            (/(auto|scroll)/.test(s.overflowX) && p.scrollWidth > p.clientWidth)) return true;
      }
      return false;
    }

    function transparentLayer(el) {
      const s = getComputedStyle(el);
      return s.opacity === "0" || (el.matches("div, span") && s.position === "absolute" &&
        !el.childElementCount && !el.textContent.trim() && isTransparent(s.backgroundColor) && s.backgroundImage === "none");
    }

    for (const item of elements) {
      const { el, rect: r, selector } = item;
      if (tested >= 80) break;
      if (!el.matches(button) || r.width < 24 || r.height < 24 || r.height > 100 ||
          r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight ||
          !isPointerTarget(item) || el.closest('[aria-disabled=true]') || el.getClientRects().length !== 1 || floating(el)) continue;
      tested++;
      const center = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      if (!el.contains(document.elementFromPoint(center.x, center.y))) continue;
      const misses = [];
      for (const dx of grid) for (const dy of grid) {
        if (dx === 0.5 && dy === 0.5) continue;
        const x = Math.round(r.left + r.width * dx), y = Math.round(r.top + r.height * dy);
        const hit = document.elementFromPoint(x, y);
        if (!hit || el.contains(hit) || hit.contains(el) || hit.closest("label")?.control === el ||
            !document.elementsFromPoint(x, y).includes(el)) continue;
        const other = hit.closest(control);
        if (other ? other.contains(el) : !transparentLayer(hit)) continue;
        misses.push({ blocker: other || hit, x, y });
      }
      // A single sampled edge (5/25) is insufficient evidence.
      for (const [blocker, points] of Map.groupBy(misses, p => p.blocker)) {
        if (points.length < 8 || floating(blocker)) continue;
        const blockerSelector = getSelector(blocker);
        const { x, y } = points[0];
        issues.push({ category: "partial-hit-target", severity: "warn", selector, uxlyId: getUxlyId(el),
          rect: r, blockerSelector, blockerUxlyId: getUxlyId(blocker),
          samples, intercepted: points.length, center, example: { x, y },
          message: `"${selector}" receives center hits, but "${blockerSelector}" intercepts ${points.length} of ${samples} probes, including (${x}, ${y}). Separate the hit areas or let decoration ignore pointer events.` });
        break;
      }
    }
    return issues;
  }

  function analyzeInteractionClarity(elements) {
    const issues = [...analyzeCrossedLabels(elements), ...analyzePartialHits(elements)];
    const actions = elements.filter(item => item.el.matches('a, button, [role="link"], [role="button"]') &&
      isPointerTarget(item) && !item.el.closest('[aria-disabled="true"], [aria-hidden="true"], pre, code'));
    const ratio = (a, b) => contrastRatio(relativeLuminance(a), relativeLuminance(b));
    const label = el => (el.innerText ?? el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 60);

    // A delegated click listener cannot be inferred from markup. Only
    // report the observable mismatch between visual and keyboard cues.
    for (const { el, styles, rect, selector } of elements) {
      if (!el.matches("div, span") || el.tabIndex >= 0 || el.childElementCount ||
          el.closest("a, button, label, summary, [role], [tabindex], [contenteditable]") ||
          rect.height < 24 || rect.height > 72 || rect.width < 48 || rect.width > 340 ||
          parseFloat(styles.paddingLeft) < 8 || parseFloat(styles.paddingRight) < 8 ||
          parseFloat(styles.borderRadius) < 2 || isTransparent(styles.backgroundColor) ||
          !hasDirectText(el) || getComputedStyle(el).cursor !== "pointer") continue;
      if (document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) === el) {
        issues.push({ category: "button-without-semantics", severity: "warn", selector,
          message: `"${selector}" looks clickable but has no control role or keyboard focus. Use a button for an action or remove the pointer cue.` });
      }
    }

    function checkImageControl({ el, selector, rect }) {
      if (!el.matches('button, a[href], [role="button"], [role="link"]') ||
          !el.querySelector("img, svg") || label(el) || hasExplicitName(el) ||
          Array.from(el.labels || []).some(hasLabelContent)) return;
      // Skipped content-visibility:auto subtrees can have a box but no
      // rendered text or accessibility node until the user scrolls.
      if (el.checkVisibility?.({ contentVisibilityAuto: true }) === false) return;
      const parts = el.querySelectorAll("img, svg, [aria-label], [aria-labelledby]");
      if (Array.from(parts).some(node => !node.closest('[aria-hidden="true"], [hidden]') &&
          (hasExplicitName(node) || node.alt?.trim() || node.querySelector("title")?.textContent.trim()))) return;
      issues.push({ category: "unnamed-image-control", severity: "error", selector, rect, uxlyId: getUxlyId(el),
        message: `"${selector}" at (${rect.left}, ${rect.top}) contains only graphics with no detectable control name. Add a descriptive label or text alternative.` });
    }

    function checkInlineLink({ el, selector }) {
      const parent = el.parentElement;
      if (!el.matches("a[href]") || el.childElementCount || !label(el) ||
          el.closest("nav, [role=navigation]") || !Array.from(parent.childNodes).some(node =>
            node.nodeType === Node.TEXT_NODE && /\p{L}{2}/u.test(node.textContent))) return;
      const s = getComputedStyle(el), p = getComputedStyle(parent);
      if (s.display !== "inline" || /flex|grid/.test(p.display) || s.textDecorationLine !== "none" ||
          s.font !== p.font || s.borderBottomWidth !== "0px" || s.boxShadow !== "none" ||
          !isTransparent(s.backgroundColor) || s.backgroundImage !== "none" ||
          ["::before", "::after"].some(part => getComputedStyle(el, part).content !== "none")) return;
      const bg = getEffectiveBackgroundColor(parent);
      if (!bg) return;
      const link = getEffectiveTextColor(el, bg), text = getEffectiveTextColor(parent, bg);
      if (!link || !text) return;
      const contrast = ratio(link, text);
      const adjacent = direction => {
        let node = el[direction];
        while (node?.nodeType === Node.TEXT_NODE && !node.textContent.trim()) node = node[direction];
        return node?.nodeType === Node.ELEMENT_NODE ? node : null;
      };
      const cue = [adjacent("previousSibling"), adjacent("nextSibling")].find(node =>
        node?.matches("u, span, em, strong") && !node.matches("[role], [tabindex], [onclick]") &&
        !node.children.length && isVisible(node) && getComputedStyle(node).textDecorationLine.includes("underline") &&
        Math.max(node.getBoundingClientRect().left - el.getBoundingClientRect().right,
          el.getBoundingClientRect().left - node.getBoundingClientRect().right) <= parseFloat(s.fontSize) &&
        Math.abs(node.getBoundingClientRect().top - el.getBoundingClientRect().top) < 3);
      const title = `"${selector}" (“${label(el)}”)`;
      if (cue && contrast < 3) {
        issues.push({ category: "misleading-link-cue", severity: "warn", selector, cue: getSelector(cue),
          message: `The underline is on “${label(cue)}”, which lacks link semantics. Underline the adjacent link ${title} instead.` });
      } else {
        issues.push({ category: "indistinct-inline-link", severity: contrast < 3 ? "warn" : "info", selector,
          textContrast: +contrast.toFixed(2),
          message: `${title} lacks a non-color cue in prose (${contrast.toFixed(2)}:1 against surrounding text). Consider underlining it and check hover and focus styles.` });
      }
    }

    // Restrict the comparison to a shared action row, including wrapped cells.
    const cancel = actions.filter(item => /^cancel$/i.test(label(item.el)));
    for (const item of actions) {
      checkImageControl(item);
      checkInlineLink(item);
      const { el, selector, rect } = item;
      if (el.matches('button, a[href], [role="button"]') && getComputedStyle(el).cursor === "not-allowed" &&
          Number(item.styles.opacity) <= 0.6 && !el.closest(':disabled, [aria-disabled="true"]')) {
        issues.push({ category: "conflicting-disabled-state", severity: "warn", selector,
          message: `"${selector}" looks disabled, but exposes an enabled control. Check keyboard behavior and the disabled state.` });
      }
      if (!/^(next|continue)$/i.test(label(el))) continue;
      const back = cancel.find(other => {
        const r = other.rect;
        const gap = Math.max(r.left - rect.right, rect.left - r.right);
        const group = el.parentElement.parentElement;
        return gap >= 0 && gap <= 120 && Math.abs(r.top + r.bottom - rect.top - rect.bottom) <= 12 &&
          r.width * r.height > 1.5 * rect.width * rect.height &&
          el.closest("form, article, section, dialog") === other.el.closest("form, article, section, dialog") &&
          (el.parentElement === other.el.parentElement || (group && !group.matches("body, main") && group.contains(other.el)));
      });
      if (!back || isTransparent(back.styles.backgroundColor)) continue;
      const bg = getEffectiveBackgroundColor(el), fill = getEffectiveBackgroundColor(back.el);
      const fg = bg && getEffectiveTextColor(el, bg);
      if (fg && fill && ratio(fg, bg) < 3 && ratio(fill, bg) >= 3) {
        issues.push({ category: "inverted-action-hierarchy", severity: "warn", selector, cancel: back.selector,
          message: `“${label(el)}” (${selector}) has only ${ratio(fg, bg).toFixed(2)}:1 text contrast beside a larger filled Cancel action. Check which action should stand out.` });
      }
    }
    return { issues };
  }

  function analyzeResponsiveLayout(elements) {
    const issues = [];
    // In quirks mode the body can carry the page's full scroll width.
    const root = document.scrollingElement || document.documentElement;
    const width = Math.min(innerWidth, root.clientWidth || innerWidth);
    const pageWidth = root.scrollWidth;
    const scale = window.visualViewport?.scale || 1;
    const control = "a[href],button,input,select,textarea,[role=button],[role=link],[role=tab]";
    const excluded = '[inert],[aria-hidden=true],[aria-roledescription="carousel"],[aria-roledescription="slide"]';
    const eligible = elements.filter(item => !item.el.closest(excluded));
    const metrics = { layoutWidth: width, pageWidth, scale, offscreenControls: 0 };

    // Ignore decorative spill and the contents of local scrollers or clips.
    if (pageWidth > width + EDGE_TOLERANCE) {
      const rtl = getComputedStyle(root).direction === "rtl";
      const exceeds = rect => rtl ? rect.left + scrollX < -EDGE_TOLERANCE
        : rect.right + scrollX > width + EDGE_TOLERANCE;
      const outside = eligible.filter(({ el, rect, styles }) => {
        if (!exceeds(rect) || styles.position === "fixed") return false;
        const isControl = el.matches(control);
        if (!isControl && !directTextRects(el).some(exceeds)) return false;
        for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
          const s = getComputedStyle(p);
          if (s.position === "fixed" || (s.overflowX !== "visible" && !exceeds(p.getBoundingClientRect()))) return false;
        }
        if (isControl && (rtl ? rect.right + scrollX <= 0 : rect.left + scrollX >= width)) {
          metrics.offscreenControls++;
        }
        return true;
      });
      if (outside.length) {
        const example = outside.find(item => item.el.matches(control)) ?? outside[0];
        issues.push({ category: "horizontal-overflow", severity: "warn", selector: example.selector,
          message: `Page content extends outside the ${width}px layout. The page is ${pageWidth}px wide and ${metrics.offscreenControls} controls are entirely outside the initial horizontal view. Check "${example.selector}" and constrain wide content locally.` });
      }
    }

    // A mobile browser can shrink an entire desktop layout to fit the screen,
    // leaving no horizontal scrollbar. Check the actual scale, not just metadata.
    if (scale < 0.8 && width * scale <= 700 && eligible.some(item => hasDirectText(item.el))) {
      issues.push({ category: "mobile-scale", severity: "warn",
        message: `The browser displays a ${width}px layout at ${Math.round(scale * 100)}% scale. Check the viewport meta tag and use responsive widths so text remains readable.` });
    }

    const targets = new Map(eligible.filter(item => item.el.matches(control) && isPointerTarget(item))
      .map(item => [item.el, item]));
    const tiny = new Map();
    for (const { el, styles } of eligible) {
      const size = parseFloat(styles.fontSize);
      if (!(size > 0 && size < 11) || el.closest("sup,sub,pre,code")) continue;
      const owner = el.closest(control + ",label");
      if (!owner || !(targets.has(owner) || owner.control)) continue;
      const text = Array.from(el.childNodes).filter(node => node.nodeType === Node.TEXT_NODE)
        .map(node => node.textContent).join("");
      if (!/[\p{L}\p{N}].*[\p{L}\p{N}]/u.test(text)) continue;
      // Skip hidden accessibility labels and text behind another surface.
      const painted = directTextRects(el).some(r => r.width > 2 && r.height > 2 &&
        owner.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)));
      if (painted) tiny.set(owner, Math.min(tiny.get(owner) ?? Infinity, size));
    }
    metrics.tinyControls = tiny.size;
    if (tiny.size) {
      const selector = getSelector(tiny.keys().next().value);
      issues.push({ category: "tiny-ui-text", severity: "warn", selector,
        message: `Control text below 11px appears on ${tiny.size} visible controls, including "${selector}". The smallest text is ${Math.min(...tiny.values())}px. Increase the label size for legibility.` });
    }

    // Require a direct peer to win the center hit test and cover most of the
    // target. The lower control must also participate in the hit stack.
    const overlaps = [];
    for (const { el, rect: r, selector } of targets.values()) {
      if (el.getClientRects().length !== 1) continue;
      const x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2;
      if (x < 0 || y < 0 || x >= width || y >= innerHeight) continue;
      const other = targets.get(document.elementFromPoint(x, y)?.closest(control));
      if (!other || other.el === el || other.el.parentElement !== el.parentElement) continue;
      const b = other.rect;
      const overlapW = Math.min(r.right, b.right) - Math.max(r.left, b.left);
      const overlapH = Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top);
      if (overlapW * overlapH < r.width * r.height * 0.65 || !document.elementsFromPoint(x, y).includes(el)) continue;
      overlaps.push({ selector, coveringSelector: other.selector });
    }
    metrics.overlappingControls = overlaps.length;
    if (overlaps.length) {
      const { selector, coveringSelector } = overlaps[0];
      issues.push({ category: "overlapping-controls", severity: "error", selector, overlaps,
        message: `"${coveringSelector}" intercepts the center of "${selector}" and covers most of it. Separate the controls or hide the inactive one.` });
    }
    return { metrics, issues };
  }

  // ─── Findings Engine ──────────────────────────────────────

  // Observational data only. Unlike the consistency comparison this includes
  // singleton roles. Keep page length separate from first-screen density.
  function measureFrequencies(elements) {
    function inventory() {
      return { elements: 0, tags: {}, roles: {}, headingGroups: {}, textElements: 0, pointerTargets: 0 };
    }
    const page = inventory(), viewport = inventory();
    function increment(counts, key) {
      counts[key] = (Object.hasOwn(counts, key) ? counts[key] : 0) + 1;
    }
    for (const item of elements) {
      const { tag, rect } = item;
      const role = classifyRole(item);
      const heading = /^h[1-6]$/.test(role) && classifyHeadingContext(item);
      const text = hasDirectText(item.el);
      const target = isPointerTarget(item);
      function record(scope) {
        scope.elements++;
        increment(scope.tags, tag);
        if (role) increment(scope.roles, role);
        if (heading) increment(scope.headingGroups, heading);
        if (text) scope.textElements++;
        if (target) scope.pointerTargets++;
      }
      record(page);
      if (rect.left < innerWidth && rect.right > 0 && rect.top < innerHeight && rect.bottom > 0) record(viewport);
    }
    return { page, viewport, width: innerWidth, height: innerHeight };
  }

  function generateFindings(peers, elements, analyses, elementToComponent) {
    const findings = [];
    // Map selector labels to uxlyIds for post-processing
    const selectorToUxlyId = new Map();
    for (const item of elements) {
      const eid = getUxlyId(item.el);
      // Display selectors may repeat. Never attribute all matches to the last one.
      if (eid) selectorToUxlyId.set(item.selector, selectorToUxlyId.has(item.selector) ? null : eid);
    }

    const EXPECTED_VARIANTS = {
      "filled-button": { fontSize: 3, fontWeight: 2, borderRadius: 2, backgroundColor: 3, color: 3, paddingTop: 3, paddingBottom: 3, paddingLeft: 3, paddingRight: 3 },
      "ghost-button": { fontSize: 3, fontWeight: 2, borderRadius: 2, color: 3, paddingTop: 3, paddingBottom: 3, paddingLeft: 3, paddingRight: 3 },
      "icon-button": { fontSize: 3, fontWeight: 2, borderRadius: 2, paddingTop: 2, paddingBottom: 2, paddingLeft: 2, paddingRight: 2 },
      input: { fontSize: 2, fontWeight: 1, borderRadius: 1, backgroundColor: 2, paddingTop: 2, paddingBottom: 2, paddingLeft: 2, paddingRight: 2 },
      "nav-link": { fontSize: 2, fontWeight: 2, color: 2, paddingTop: 2, paddingBottom: 2, paddingLeft: 2, paddingRight: 2 },
      "footer-link": { fontSize: 2, fontWeight: 2, color: 2, paddingTop: 2, paddingBottom: 2, paddingLeft: 2, paddingRight: 2 },
      "header-link": { fontSize: 2, fontWeight: 2, color: 2, paddingTop: 2, paddingBottom: 2, paddingLeft: 2, paddingRight: 2 },
      "body-link": { fontSize: 2, fontWeight: 2, color: 3, paddingTop: 2, paddingBottom: 2, paddingLeft: 2, paddingRight: 2 },
      text: { fontFamily: 2, fontSize: 8, fontWeight: 4 },
    };

    const ROLE_LABELS = {
      "filled-button": "Filled buttons", "ghost-button": "Ghost buttons", "icon-button": "Icon buttons",
      "nav-link": "Nav links", "footer-link": "Footer links", "header-link": "Header links", "body-link": "Links",
      input: "Inputs", select: "Dropdowns",
      text: "Text elements", h1: "H1 headings", h2: "H2 headings", h3: "H3 headings",
      h4: "H4 headings", h5: "H5 headings", h6: "H6 headings", table: "Tables",
    };

    function getRoleLabel(role) {
      if (ROLE_LABELS[role]) return ROLE_LABELS[role];
      // Handle context-prefixed headings like "sidebar-h3", "nav-h2"
      const m = role.match(/^(\w+)-(h[1-6])$/);
      if (m) return `${m[1].charAt(0).toUpperCase() + m[1].slice(1)} ${m[2].toUpperCase()} headings`;
      return role;
    }

    // ── Existing consistency findings ──
    for (const { role, group, parent, children } of peers) {
      const label = `${getRoleLabel(role)} in "${getSelector(parent)}"`;
      const expected = EXPECTED_VARIANTS[role] || {};
      if (/(?:^|-)h[1-6]$/.test(role)) {
        const differences = ["fontSize", "fontWeight", "color"]
          .filter(prop => !group.properties[prop].isConsistent)
          .map(prop => `${prop} (${group.properties[prop].variants.map(v => v.value).join(", ")})`);
        if (differences.length) {
          findings.push({ severity: "error", category: "heading-inconsistency",
            message: `${label} differ in ${differences.join(", ")}. Check the styles of these peer headings.` });
        }
        continue;
      }

      for (const [prop, data] of Object.entries(group.properties)) {
        if (data.isConsistent) continue;

        const variants = data.variants;
        const nonTransparent = variants.filter((v) => !isTransparent(v.value));
        const isColorProp = prop.toLowerCase().includes("color") || prop === "backgroundColor";

        // Generic text spans carry many intentional semantic/status colors.
        // Only compare colors when this component role declares that property
        // as a constrained design-system variant.
        if (isColorProp && Object.hasOwn(expected, prop) && nonTransparent.length >= 2) {
          const parsed = nonTransparent.map((v) => ({ ...v, rgb: parseColor(v.value) })).filter((v) => v.rgb);
          for (let i = 0; i < parsed.length; i++) {
            for (let j = i + 1; j < parsed.length; j++) {
              const dist = colorDistance(parsed[i].rgb, parsed[j].rgb);
              if (dist > 0 && dist < 15) {
                findings.push({ severity: "error", category: "near-miss-color",
                  message: `${label}: Near-identical ${prop} values that should be the same design token. "${parsed[i].value}" (${parsed[i].count}x) and "${parsed[j].value}" (${parsed[j].count}x) differ by only ~${Math.round(dist)} units. Unify them.` });
              } else if (dist >= 15 && dist < 35) {
                findings.push({ severity: "warn", category: "similar-color",
                  message: `${label}: Suspiciously similar ${prop} values. "${parsed[i].value}" (${parsed[i].count}x) and "${parsed[j].value}" (${parsed[j].count}x) are close (delta ~${Math.round(dist)}). Verify these are intentionally different tokens.` });
              }
            }
          }
          if (nonTransparent.length > 4 && (role.includes("button") || role === "input")) {
            findings.push({ severity: "warn", category: "too-many-colors",
              message: `${label}: ${nonTransparent.length} distinct ${prop} values across ${group.elementCount} elements. A design system typically uses 2-3 variants. Consider consolidating.` });
          }
        }

        if (prop === "fontSize") {
          const maxExpected = expected.fontSize || 3;
          if (variants.length > maxExpected) {
            findings.push({ severity: variants.length > maxExpected + 2 ? "error" : "warn", category: "too-many-sizes",
              message: `${label}: ${variants.length} different font sizes (${variants.map((v) => v.value).join(", ")}). Expected at most ${maxExpected}. Reduce to a consistent scale.` });
          }
        }

        if (prop === "fontWeight") {
          const maxExpected = expected.fontWeight || 2;
          if (variants.length > maxExpected) {
            findings.push({ severity: "warn", category: "too-many-weights",
              message: `${label}: ${variants.length} different font weights (${variants.map((v) => `${v.value} (${v.count}x)`).join(", ")}). Typically use ${maxExpected} weights.` });
          }
        }

        if (prop === "borderRadius") {
          const meaningful = variants.filter((v) => v.value !== "0px");
          if (meaningful.length > 2) {
            findings.push({ severity: "warn", category: "inconsistent-rounding",
              message: `${label}: ${meaningful.length} distinct border-radius values (${meaningful.map((v) => v.value).join(", ")}). Pick a consistent rounding scale.` });
          }
        }

        if (prop.startsWith("padding")) {
          const nonZero = variants.filter((v) => v.value !== "0px");
          if (nonZero.length > 3 && (role.includes("button") || role === "input" || role.includes("link"))) {
            findings.push({ severity: "warn", category: "inconsistent-padding",
              message: `${label}: ${nonZero.length} different ${prop} values (${nonZero.map((v) => v.value).join(", ")}). Padding should follow a spacing scale.` });
          }
        }

        // Outlier detection is done after the property loop (see below)
      }

      // ── Outlier detection: find single-element outliers, but skip active/selected states ──
      // First, identify which elements are outliers on which properties
      const outlierProps = []; // { prop, dominant, outlierValue }
      for (const [prop, data] of Object.entries(group.properties)) {
        // mixed-fonts already checks the primary family and excludes icon and mono fonts.
        if (data.isConsistent || prop === "fontFamily") continue;
        const variants = data.variants;
        if (variants.length < 2 || variants[0].count < 3) continue;
        const outlierTotal = variants.slice(1).reduce((sum, v) => sum + v.count, 0);
        if (outlierTotal !== 1 || group.elementCount < 4) continue;
        if (prop.startsWith("padding") && isEdgeSpacing(
          children.map(item => item.el), children.map(item => item.rect), prop,
          children.map(item => parseFloat(item.styles[prop]))
        )) continue;
        const isColorProp = prop.toLowerCase().includes("color") || prop === "backgroundColor";
        if (isColorProp && isTransparent(variants[1].value)) continue;
        outlierProps.push({ prop, dominant: variants[0].value, outlierValue: variants[1].value });
      }

      // If the same element is the outlier on 2+ properties, it's likely an intentional
      // variant (active state, badge, tag, avatar, etc.) — not a bug
      if (outlierProps.length >= 2) {
        const hasVisualOutlier = outlierProps.some((o) =>
          o.prop.toLowerCase().includes("color") || o.prop === "backgroundColor" || o.prop === "borderRadius"
        );
        if (hasVisualOutlier) {
          // Skip — likely active/selected state, badge, or intentional accent element
        } else {
          findings.push({ severity: "info", category: "outlier",
            message: `${label}: 1 element differs from the other ${group.elementCount - 1} on ${outlierProps.length} properties (${outlierProps.map((o) => o.prop).join(", ")}). May be an intentional variant.` });
        }
      } else if (outlierProps.length === 1) {
        const o = outlierProps[0];
        const isTextGroup = role === "text";
        const isVisualProp = o.prop === "backgroundColor" || o.prop === "borderRadius" || o.prop === "boxShadow";
        const isColorProp = o.prop === "color" || o.prop === "backgroundColor";
        const isInteractiveRole = role.includes("button") || role.includes("link") || role === "tab";
        if (isTextGroup && (isVisualProp || isColorProp)) {
          // Skip — a single text color/background/radius is commonly a semantic
          // status, destructive action, badge, or other intentional accent.
        } else if (isInteractiveRole && isColorProp) {
          // Skip — single button/link/tab with different color is likely active/selected state
        } else {
          findings.push({ severity: "warn", category: "outlier",
            message: `${label}: ${group.elementCount - 1}/${group.elementCount} elements use ${o.prop}: ${o.dominant}, but 1 uses ${o.outlierValue}. Likely a bug — should match the others.` });
        }
      }

      const ffProp = group.properties.fontFamily;
      if (ffProp && !ffProp.isConsistent) {
        // Values are already case-normalized by normalizeValue, filter icon fonts and monospace
        const MONO_KEYWORDS = /\b(mono|monospace|sf mono|cascadia|fira code|jetbrains|consolas|menlo|courier)\b/i;
        const realFonts = ffProp.variants.filter((v) =>
          !v.value.match(/\b(icon|lucide|fontawesome|material|symbol|glyph)\b/i) &&
          !v.value.match(MONO_KEYWORDS)
        );
        // Also dedupe by primary font name (first in the list)
        const primaryFonts = new Set(realFonts.map((v) => v.value.split(",")[0].trim()));
        if (primaryFonts.size > 1) {
          findings.push({ severity: "warn", category: "mixed-fonts",
            message: `${label}: ${primaryFonts.size} different font families (${[...primaryFonts].join(", ")}). Mixing fonts within the same role is inconsistent.` });
        }
      }
    }

    // ── Spacing ──
    const spacing = analyses.spacing;
    for (const issue of spacing.slice(0, 5)) {
      findings.push({ severity: "warn", category: "cramped-text",
        message: `"${issue.elementA.selector}" (${issue.elementA.fontSize}) and "${issue.elementB.selector}" (${issue.elementB.fontSize}) are only ${issue.gap}px apart. Need at least ${Math.round(issue.avgFontSize * 0.5)}px.` });
    }
    if (spacing.length > 5) {
      findings.push({ severity: "warn", category: "cramped-text",
        message: `${spacing.length - 5} more heading/text pairs are too close together.` });
    }

    // ── Color palette (dedupe near-identical colors) ──
    const rawColors = new Set();
    for (const item of elements) {
      for (const cStr of [item.styles.color, item.styles.backgroundColor]) {
        if (cStr && !isTransparent(cStr)) rawColors.add(cStr);
      }
    }
    const colorList = [];
    for (const cStr of rawColors) {
      const rgb = parseColor(cStr);
      if (!rgb || ![rgb.r, rgb.g, rgb.b].every(Number.isFinite)) continue;
      const isDupe = colorList.some((existing) => colorDistance(existing, rgb) < 10);
      if (!isDupe) colorList.push(rgb);
    }
    // Raise threshold if charts are present — charts legitimately use many data-series colors
    const hasCharts = analyses.charts && analyses.charts.length > 0;
    const sprawlThreshold = hasCharts ? 30 : 20;
    if (colorList.length > sprawlThreshold) {
      findings.push({ severity: "warn", category: "color-sprawl",
        message: `Page uses ~${colorList.length} perceptually distinct colors. A well-constrained system uses ${hasCharts ? "15-25 (with charts)" : "8-15"}. Colors may be set ad-hoc instead of from a token palette.` });
    }

    // ── WCAG Contrast ──
    reportUnverifiedContrast(findings, analyses.unverifiedContrast);
    const contrast = analyses.contrast;
    const palette = analyses.palette;
    if (contrast.length > 0) {
      const count = contrast.length;
      const shown = contrast.slice(0, 5);
      for (const c of shown) {
        let suggestion = "";
        // Try to suggest a palette shade that would fix the contrast
        if (palette.mainColorCount >= 2) {
          const fgM = c.fgColor.match(/rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
          const bgM = c.bgColor.match(/rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
          if (fgM && bgM) {
            const fgRgb = { r: +fgM[1], g: +fgM[2], b: +fgM[3] };
            const bgRgb = { r: +bgM[1], g: +bgM[2], b: +bgM[3] };
            const fgOklch = rgbToOklch(fgRgb.r, fgRgb.g, fgRgb.b);
            const bgOklch = rgbToOklch(bgRgb.r, bgRgb.g, bgRgb.b);
            const fgIsNeutral = fgOklch[1] < 0.03; // near-achromatic (white/gray/black)
            const bgIsNeutral = bgOklch[1] < 0.03;

            // Determine: should we fix fg or bg?
            // If fg is white/black on a colored bg → suggest a darker/lighter bg shade
            // If fg is colored on neutral bg → suggest a different fg shade
            // If both colored → suggest fixing whichever is closer to a palette color
            let fixTarget = "fg"; // "fg" = suggest new foreground, "bg" = suggest new background
            let matchRole = null, matchDist = Infinity;

            if (fgIsNeutral && !bgIsNeutral) {
              // White/black text on colored background → darken/lighten the bg
              fixTarget = "bg";
              for (const rh of palette.roleHues) {
                const d = hueDist(bgOklch[2], rh.hue);
                if (d < matchDist) { matchDist = d; matchRole = rh.role; }
              }
            } else if (!fgIsNeutral && bgIsNeutral) {
              // Colored text on neutral background → adjust the fg
              fixTarget = "fg";
              for (const rh of palette.roleHues) {
                const d = hueDist(fgOklch[2], rh.hue);
                if (d < matchDist) { matchDist = d; matchRole = rh.role; }
              }
            } else {
              // Both colored or both neutral — match the more chromatic one
              for (const rh of palette.roleHues) {
                const dFg = hueDist(fgOklch[2], rh.hue);
                const dBg = hueDist(bgOklch[2], rh.hue);
                if (dFg < matchDist) { matchDist = dFg; matchRole = rh.role; fixTarget = "fg"; }
                if (dBg < matchDist) { matchDist = dBg; matchRole = rh.role; fixTarget = "bg"; }
              }
            }

            if (matchRole && matchDist < 40 && palette.shadeScales[matchRole]) {
              const shades = palette.shadeScales[matchRole].map(s => ({
                shade: s.shade, L: s.L, C: s.C, H: s.H,
              }));
              if (fixTarget === "bg") {
                // Find a bg shade that gives enough contrast with white/black fg
                const fix = findContrastingShade(shades, fgRgb, c.required);
                if (fix) {
                  suggestion = ` Try ${matchRole}-${fix.shade} (${fix.hex}) as background (${fix.ratio}:1 contrast).`;
                }
              } else {
                const fix = findContrastingShade(shades, bgRgb, c.required);
                if (fix) {
                  suggestion = ` Try ${matchRole}-${fix.shade} (${fix.hex}) as text color (${fix.ratio}:1 contrast).`;
                }
              }
            }
          }
        }
        findings.push({ severity: "error", category: "low-contrast", uxlyId: c.uxlyId,
          message: `"${c.selector}" has contrast ratio ${c.ratio}:1 (requires ${c.required}:1 for ${c.isLarge ? "large" : "normal"} text). Foreground: ${c.fgColor}, background: ${c.bgColor}.${suggestion || " Increase the contrast to meet WCAG AA."}` });
      }
      if (count > 5) {
        findings.push({ severity: "error", category: "low-contrast",
          message: `${count - 5} more elements fail WCAG AA contrast requirements. Review all text elements for sufficient color contrast.` });
      }
    }

    // ── Tap Targets ──
    const taps = analyses.tapTargets;
    if (taps.tooSmall.length > 0) {
      const shown = taps.tooSmall.slice(0, 3);
      for (const t of shown) {
        findings.push({ severity: "warn", category: "tiny-tap-target",
          message: `"${t.selector}" is ${t.width}x${t.height}px and too close to another target. Increase its size to 24x24px or add space around it.` });
      }
      if (taps.tooSmall.length > 3) {
        findings.push({ severity: "warn", category: "tiny-tap-target",
          message: `${taps.tooSmall.length - 3} more interactive elements are smaller than 24x24px with insufficient spacing.` });
      }
    }
    if (taps.tooCrowded.length > 0) {
      const shown = taps.tooCrowded.slice(0, 3);
      for (const t of shown) {
        findings.push({ severity: "info", category: "crowded-tap-targets",
          message: `"${t.selectorA}" and "${t.selectorB}" are only ${t.gap}px apart. Adjacent tap targets should have at least 8px spacing.` });
      }
      if (taps.tooCrowded.length > 3) {
        findings.push({ severity: "info", category: "crowded-tap-targets",
          message: `${taps.tooCrowded.length - 3} more pairs of interactive elements are too close together.` });
      }
    }

    // ── Sibling Misalignment ──
    const alignment = analyses.alignment;
    if (alignment.length > 0) {
      const shown = alignment.slice(0, 5);
      for (const a of shown) {
        findings.push({ severity: "warn", category: "misaligned-siblings",
          message: `"${a.childA}" and "${a.childB}" (in "${a.parentSelector}") have ${a.axis} edges ${a.offset}px off. Siblings in the same row/column should align exactly.` });
      }
      if (alignment.length > 5) {
        findings.push({ severity: "warn", category: "misaligned-siblings",
          message: `${alignment.length - 5} more sibling element pairs are slightly misaligned (1-3px off).` });
      }
    }

    // ── Inconsistent Gaps ──
    const gaps = analyses.gaps;
    for (const g of gaps.slice(0, 5)) {
      findings.push({ severity: "warn", category: "inconsistent-gap",
        message: `"${g.parentSelector}": ${g.childCount} repeated items have inconsistent ${g.direction} gaps (${g.gaps.join(", ")}px). Median is ${g.meanGap}px, max deviation is ${g.maxDeviation}px. Gaps should be uniform.` });
    }

    // ── Line Length ──
    const textLikeTags = new Set(["p", "li", "div", "blockquote", "dd"]);
    for (const item of elements) {
      if (!textLikeTags.has(item.tag)) continue;
      if (!hasDirectText(item.el)) continue;
      if (item.rect.width < 200) continue;
      const fontSize = parseFloat(item.styles.fontSize);
      if (fontSize < 10) continue;
      const estimatedChars = item.rect.width / (fontSize * 0.5);
      if (estimatedChars > 75) {
        findings.push({ severity: "info", category: "line-too-long",
          message: `"${item.selector}" has ~${Math.round(estimatedChars)} characters per line (${item.rect.width}px wide at ${item.styles.fontSize}). Optimal line length is 45-75 characters for readability.` });
      }
    }
    // Cap line-length findings
    const lineLengthFindings = findings.filter((f) => f.category === "line-too-long");
    if (lineLengthFindings.length > 5) {
      const excess = lineLengthFindings.slice(5);
      for (const f of excess) findings.splice(findings.indexOf(f), 1);
      findings.push({ severity: "info", category: "line-too-long",
        message: `${lineLengthFindings.length - 5} more text blocks exceed the recommended 75-character line length.` });
    }

    // ── Line-Height Too Tight ──
    const blockTags = new Set(["p", "li", "div", "td", "dd", "blockquote"]);
    const tightLineHeightFound = [];
    for (const item of elements) {
      if (!blockTags.has(item.tag)) continue;
      if (!hasDirectText(item.el)) continue;
      const fontSize = parseFloat(item.styles.fontSize);
      const lineHeight = parseFloat(item.styles.lineHeight);
      if (!Number.isFinite(lineHeight) || lineHeight === 0) continue;
      // Large display type often uses tighter leading. Allow rounding to a whole pixel.
      const minimum = fontSize * (fontSize >= 24 ? 1.1 : 1.2);
      if (lineHeight + 0.5 >= minimum) continue;
      // Only flag multi-line elements. Padding and fixed height can make one
      // line of text look like several lines when measured by the outer box.
      const rects = directTextRects(item.el);
      if (rects.some(r => Math.abs(r.top - rects[0].top) > lineHeight / 2)) {
        tightLineHeightFound.push(item);
      }
    }
    analyses.tightLineHeight = tightLineHeightFound.map(item => item.selector);
    for (const item of tightLineHeightFound.slice(0, 5)) {
      const ratio = (parseFloat(item.styles.lineHeight) / parseFloat(item.styles.fontSize)).toFixed(2);
      findings.push({ severity: "warn", category: "tight-line-height",
        message: `"${item.selector}" has line-height ratio of ${ratio} (${item.styles.lineHeight} / ${item.styles.fontSize}). Consider increasing line-height for multi-line text.` });
    }
    if (tightLineHeightFound.length > 5) {
      findings.push({ severity: "warn", category: "tight-line-height",
        message: `${tightLineHeightFound.length - 5} more text blocks have line-height below 1.2x their font size.` });
    }

    // ── Text Truncation ──
    const truncation = analyses.truncation;
    const ellipsis = truncation.filter((t) => t.type === "ellipsis");
    const clipped = truncation.filter((t) => t.type === "clipped");

    for (const t of clipped.slice(0, 5)) {
      const vertical = t.scrollHeight > t.clientHeight + 1;
      const needed = vertical ? t.scrollHeight : t.scrollWidth;
      const available = vertical ? t.clientHeight : t.clientWidth;
      findings.push({ severity: "warn", category: "text-clipped",
        message: `"${t.selector}" has text silently clipped without ellipsis. Content is ${needed}px ${vertical ? "high" : "wide"} but the container is ${available}px. Allow more space or show an ellipsis.` });
    }
    if (clipped.length > 5) {
      findings.push({ severity: "warn", category: "text-clipped",
        message: `${clipped.length - 5} more elements have silently clipped text.` });
    }
    if (ellipsis.length > 3) {
      findings.push({ severity: "info", category: "text-truncated",
        message: `${ellipsis.length} elements show an ellipsis. Verify the truncated content isn't critical information.` });
    }

    // ── Z-Index Issues ──
    const zIndex = analyses.zIndex;
    if (zIndex.blockedInteractive.length > 0) {
      for (const b of zIndex.blockedInteractive.slice(0, 3)) {
        findings.push({ severity: "error", category: "blocked-interactive",
          message: `"${b.blockedSelector}" (z-index:${b.interactiveZ}) is covered by "${b.blockerSelector}" (z-index:${b.blockerZ}). Users cannot click this element.` });
      }
    }
    if (zIndex.excessiveZIndex.length > 3) {
      findings.push({ severity: "info", category: "excessive-z-index",
        message: `${zIndex.excessiveZIndex.length} non-interactive elements have z-index > 100 (up to ${Math.max(...zIndex.excessiveZIndex.map((z) => z.zIndex))}). High z-index values indicate stacking context issues. Simplify the z-index scale.` });
    }

    // ── Section Spacing ──
    const sectionSpacing = analyses.sectionSpacing;
    for (const s of sectionSpacing.slice(0, 3)) {
      findings.push({ severity: "warn", category: "inconsistent-section-spacing",
        message: `Gap between "${s.sectionA}" and "${s.sectionB}" is ${s.gap}px but the median section gap is ${s.medianGap}px. Section spacing should be consistent for visual rhythm.` });
    }

    // ── Icon Consistency (within same context) ──
    const icons = analyses.icons;
    if (icons.inconsistentWithinContext.length > 0) {
      const shown = icons.inconsistentWithinContext.slice(0, 5);
      for (const i of shown) {
        findings.push({ severity: "warn", category: "inconsistent-icon-size",
          message: `Icon "${i.selector}" is ${i.width}x${i.height}px but other icons in the same area are ${i.dominantSize}. Icons within the same context should be a consistent size.` });
      }
    }
    if (icons.misaligned.length > 0) {
      for (const i of icons.misaligned.slice(0, 3)) {
        findings.push({ severity: "warn", category: "misaligned-icon",
          message: `Icon "${i.iconSelector}" is ${i.offset}px off-center from adjacent text "${i.textSelector}". Icons should be vertically centered with their label.` });
      }
    }

    // ── Repeated Components ──
    for (const component of analyses.repeatedComponents.slice(0, 8)) {
      findings.push({ severity: "warn", category: "component-inconsistency",
        message: `"${component.parentSelector}" contains ${component.itemCount} repeated items with inconsistent structure or styling: ${component.reasons.slice(0, 4).join("; ")}.` });
    }
    if (analyses.repeatedComponents.length > 8) {
      findings.push({ severity: "warn", category: "component-inconsistency",
        message: `${analyses.repeatedComponents.length - 8} more repeated component groups are inconsistent.` });
    }

    // ── Breadcrumbs ──
    for (const breadcrumb of analyses.breadcrumbs.slice(0, 3)) {
      findings.push({ severity: "warn", category: "breadcrumb-inconsistency",
        message: `"${breadcrumb.selector}" mixes breadcrumb conventions: ${breadcrumb.reasons.join("; ")}.` });
    }

    // ── Nested Scrolling ──
    const nested = analyses.nestedScroll;
    for (const n of nested.slice(0, 3)) {
      findings.push({ severity: "warn", category: "nested-scroll",
        message: `"${n.innerSelector}" is a scrollable container nested inside "${n.outerSelector}" (also scrollable). Nested scrollable areas create scroll traps that confuse users.` });
    }
    if (nested.length > 3) {
      findings.push({ severity: "warn", category: "nested-scroll",
        message: `${nested.length - 3} more nested scrollable containers detected.` });
    }

    // ── Form Labels ──
    const labels = analyses.labels;
    if (labels.length > 0) {
      for (const l of labels.slice(0, 5)) {
        findings.push({ severity: "error", category: "missing-label", uxlyId: l.uxlyId,
          message: `"${l.selector}" (${l.type}) has no visible label, aria-label, aria-labelledby, or title. Screen readers and users cannot identify this field. Add a <label> or aria-label.` });
      }
      if (labels.length > 5) {
        findings.push({ severity: "error", category: "missing-label",
          message: `${labels.length - 5} more form fields are missing accessible labels.` });
      }
    }

    // ── Cramped Padding ──
    const cramped = analyses.crampedPadding;
    if (cramped.length > 0) {
      for (const c of cramped.slice(0, 5)) {
        const measured = c.source === "masked-pixel";
        const label = c.uxlyId ? `"${c.selector}"` : `The panel at (${c.rect.left}, ${c.rect.top})`;
        findings.push({ severity: "warn", category: "cramped-padding", uxlyId: c.uxlyId, rect: c.rect,
          message: measured
            ? `${label} has little space between visible text and the edge (${c.crampedSides.join(", ")}). Increase the space around the text.`
            : `${label} has text close to its edges according to layout. CSS padding on tight sides: ${c.crampedSides.join(", ")}. Check the rendered spacing.` });
      }
      if (cramped.length > 5) {
        findings.push({ severity: "warn", category: "cramped-padding",
          message: `${cramped.length - 5} more containers have insufficient padding around their text content.` });
      }
    }

    // ── Nested Panels ──
    const nestedPanels = analyses.nestedPanels;
    if (nestedPanels.length > 0) {
      const shown = nestedPanels.slice(0, 5);
      for (const p of shown) {
        findings.push({ severity: "warn", category: "nested-panel", uxlyId: p.uxlyId,
          message: `"${p.innerName}" (${p.innerSize}) has a separate frame inside "${p.outerName}" (${p.outerSize}). Consider removing the inner frame to clarify the grouping.` });
      }
      if (nestedPanels.length > 5) {
        findings.push({ severity: "warn", category: "nested-panel",
          message: `${nestedPanels.length - 5} more nested panel-in-panel instances detected. Excessive nesting adds visual weight and reduces content hierarchy clarity.` });
      }
    }

    // ── Adjacent Panels ──
    const adjacentPanels = analyses.adjacentPanels;
    for (const p of adjacentPanels.slice(0, 5)) {
      findings.push({ severity: "warn", category: "adjacent-panels", uxlyId: p.uxlyId,
        message: `"${p.nameA}" and "${p.nameB}" are only ${p.gap}px apart. Bordered panels stacked this close create visual tension — add at least 8px spacing between them.` });
    }
    if (adjacentPanels.length > 5) {
      findings.push({ severity: "warn", category: "adjacent-panels",
        message: `${adjacentPanels.length - 5} more pairs of adjacent panels are nearly touching.` });
    }

    // ── Rounded Border Sprawl ──
    const roundedSprawl = analyses.roundedBorderSprawl;
    if (roundedSprawl.tooManyVariants) {
      const radii = roundedSprawl.distinctRadii.map((r) => `${r} (${roundedSprawl.radiusCounts[r]}x)`).join(", ");
      findings.push({ severity: "warn", category: "border-radius-sprawl",
        message: `${roundedSprawl.distinctRadii.length} distinct border-radius values on large containers: ${radii}. A design system typically uses 2-3 radius values. Consolidate to a consistent rounding scale.` });
    }
    if (roundedSprawl.overuse) {
      findings.push({ severity: "info", category: "rounded-panel-overuse",
        message: `${roundedSprawl.totalRoundedPanels} large containers have rounded corners. Excessive rounding can make the UI feel cluttered — consider using sharp corners for outer containers and reserving rounding for inner cards/components.` });
    }

    // ── Color Palette Harmony ──
    // (palette already declared above in contrast section)
    if (palette.mainColorCount >= 2) {
      const srcLabel = palette.paletteSource === "css-variables" ? "CSS custom properties" : "hardcoded colors";
      const hueList = palette.roleHues.map(r => `${r.role}: ${r.hex} (${Math.round(r.hue)}°)`).join(", ");

      // Build shade scale summary for the detected message
      const scaleSnippets = [];
      for (const rh of palette.roleHues) {
        const scale = palette.shadeScales[rh.role];
        if (scale) {
          const s50 = scale.find(s => s.shade === 50);
          const s500 = scale.find(s => s.shade === 500);
          const s900 = scale.find(s => s.shade === 900);
          if (s50 && s500 && s900) {
            scaleSnippets.push(`${rh.role}: ${s50.hex}→${s500.hex}→${s900.hex}`);
          }
        }
      }

      findings.push({ severity: "info", category: "palette-detected",
        message: `Detected ${palette.mainColorCount} main palette colors from ${srcLabel}: ${hueList}. Best-matching color wheel strategy: ${palette.bestStrategy} (alignment: ${palette.alignmentScore}%).` });

      if (scaleSnippets.length > 0) {
        findings.push({ severity: "info", category: "palette-shades",
          message: `Generated shade scales (50→500→900): ${scaleSnippets.join(" | ")}. Use lighter shades (50-200) for backgrounds and darker shades (700-900) for text to maintain palette cohesion and WCAG contrast.` });
      }

      if (palette.paletteSource === "css-variables" && palette.alignmentScore !== null && palette.alignmentScore < 60) {
        findings.push({ severity: "warn", category: "palette-harmony",
          message: `Palette colors are poorly aligned on the color wheel (${palette.alignmentScore}% alignment to "${palette.bestStrategy}" strategy, avg offset: ${palette.avgOffset}°). Colors may look arbitrary rather than intentional.` });
      }

      for (const s of palette.suggestions) {
        const severity = palette.paletteSource === "css-variables" && s.offset > 25 ? "warn" : "info";
        // Include the full shade scale for the suggested color
        const suggestedOklch = rgbToOklch(...oklchToRgb(s.currentHue ? palette.roleHues.find(r => r.role === s.role)?.L || 0.5 : 0.5, palette.roleHues.find(r => r.role === s.role)?.C || 0.15, s.targetHue));
        const suggestedShades = generateShades(suggestedOklch[0], suggestedOklch[1], s.targetHue);
        const s50 = shadeToHex(suggestedShades.find(sh => sh.shade === 50));
        const s500 = s.suggestedHex;
        const s900 = shadeToHex(suggestedShades.find(sh => sh.shade === 900));

        findings.push({ severity, category: "palette-suggestion",
          message: `${s.role}: hue ${s.currentHue}° is ${s.offset}° off the ideal "${palette.bestStrategy}" position (${s.targetHue}°). Current: ${s.currentHex} → suggested: ${s500} (shades: ${s50}→${s500}→${s900}).` });
      }
    }

    // ── Surface / Background Layer Consistency ──
    if (palette.surfaceLayers && palette.surfaceLayers.length > 0) {
      for (const group of palette.surfaceLayers) {
        const layerList = group.layers.map(l => `${l.name}: ${l.hex} (L:${l.L})`).join(", ");

        findings.push({ severity: "info", category: "surface-layers",
          message: `Detected ${group.layers.length} surface/background layers (sorted by lightness): ${layerList}. Lightness steps: ${group.lightnessSteps.map(s => (s * 100).toFixed(1) + "%").join(", ")}.` });

        // Utility class backgrounds may represent unrelated brand and content
        // colors. Only named design tokens provide evidence of an elevation scale.
        if (!group.layers.some(layer => layer.name.startsWith("--"))) continue;
        if (group.stepConsistency < 50 && group.lightnessSteps.length >= 2) {
          const steps = group.lightnessSteps.map(s => (s * 100).toFixed(1) + "%").join(", ");
          findings.push({ severity: "warn", category: "surface-step-consistency",
            message: `Surface layers have uneven lightness steps (${steps}). Consistent spacing creates a more predictable elevation system. Step consistency: ${group.stepConsistency}%.` });

          if (group.suggestedLayers.length > 0) {
            const suggested = group.suggestedLayers.map(l => `${l.shade}: ${l.hex}`).join(", ");
            findings.push({ severity: "info", category: "surface-suggestion",
              message: `Suggested evenly-spaced layers: ${suggested}.` });
          }
        }

        if (!group.hueConsistent) {
          findings.push({ severity: "warn", category: "surface-hue-drift",
            message: `Surface layers have inconsistent hue — the tint color shifts between layers. Surface/background tokens should maintain the same hue for visual cohesion.` });
        }
      }
    }

    findings.push(...analyses.visualHierarchy.issues, ...analyses.responsive.issues, ...analyses.structure.issues);
    appendInteractionFindings(findings, analyses.interactionClarity.issues);

    // Sort: errors first, then warns, then info
    const severityOrder = { error: 0, warn: 1, info: 2 };
    findings.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);

    // Tag findings with componentId by extracting selector from message
    for (const f of findings) {
      if (f.uxlyId) f.componentId ??= elementToComponent[f.uxlyId];
      if (f.componentId || f.uxlyId) continue;
      // Messages reference selectors as "selector" (quoted)
      const m = f.message.match(/^"([^"]+)"/);
      if (m) {
        const eid = selectorToUxlyId.get(m[1]);
        if (eid && elementToComponent[eid]) {
          f.componentId = elementToComponent[eid];
        }
      }
    }

    return findings;
  }

  function appendInteractionFindings(findings, issues) {
    const interactions = Map.groupBy(issues, issue => issue.category + issue.severity);
    for (const group of interactions.values()) {
      findings.push(...group.slice(0, 3));
      if (group.length > 3) {
        const { category, severity } = group[0];
        findings.push({ category, severity,
          message: `${group.length - 3} more examples of ${category}. See analyses.interactionClarity.issues.` });
      }
    }
  }

  // ─── Scoring ──────────────────────────────────────────────

  function computeScore(findings, a) {
    const weights = { readability: 25, hierarchy: 20, interaction: 20, layout: 20, consistency: 15 };
    const dimensions = Object.fromEntries(Object.entries(weights).map(([key, weight]) =>
      [key, { weight, score: 100, deductions: [] }]));

    // Counts come from the underlying measurements, before the presentation
    // layer groups repeated findings. Informational observations never score.
    const counts = {
      "low-contrast": a.contrast.length,
      "missing-label": a.labels.length,
      "tight-line-height": a.tightLineHeight.length,
      "cramped-text": a.spacing.length,
      "tiny-ui-text": a.responsive.metrics.tinyControls,
      "overlapping-controls": a.responsive.metrics.overlappingControls,
      "tiny-tap-target": a.tapTargets.tooSmall.length,
      "blocked-interactive": a.zIndex.blockedInteractive.length,
      "text-clipped": a.truncation.filter(t => t.type === "clipped").length,
      "misaligned-siblings": a.alignment.length,
      "inconsistent-gap": a.gaps.length,
      "component-inconsistency": a.repeatedComponents.length,
      "cramped-padding": a.crampedPadding.length,
      "nested-scroll": a.nestedScroll.length,
      "inconsistent-icon-size": a.icons.inconsistentWithinContext.length,
      "misaligned-icon": a.icons.misaligned.length,
      "breadcrumb-inconsistency": a.breadcrumbs.length,
      "inconsistent-section-spacing": a.sectionSpacing.length,
      "nested-panel": a.nestedPanels.length,
      "adjacent-panels": a.adjacentPanels.length,
    };
    for (const issue of a.interactionClarity.issues) {
      if (issue.severity !== "info") counts[issue.category] = (counts[issue.category] || 0) + 1;
    }

    function dimension(category) {
      if (["low-contrast", "tight-line-height", "tiny-ui-text", "cramped-text", "missing-label"].includes(category)) return "readability";
      if (["weak-heading-hierarchy", "visual-clutter", "color-sprawl", "inverted-action-hierarchy"].includes(category)) return "hierarchy";
      if (["misleading-link-cue", "indistinct-inline-link", "unnamed-image-control", "blocked-interactive",
        "button-without-semantics", "conflicting-disabled-state", "crossed-labels",
        "partial-hit-target", "indistinguishable-choices",
        "overlapping-controls", "tiny-tap-target"].includes(category)) return "interaction";
      if (["horizontal-overflow", "mobile-scale", "inconsistent-section-spacing", "misaligned-siblings",
        "inconsistent-gap", "text-clipped", "nested-scroll", "cramped-padding", "nested-panel",
        "adjacent-panels", "responsive-missing-submit", "oversized-navigation"].includes(category)) return "layout";
      return "consistency";
    }

    const impact = {
      "misleading-link-cue": 36, "inverted-action-hierarchy": 30, "visual-clutter": 40,
      "weak-heading-hierarchy": 24, "blocked-interactive": 32, "overlapping-controls": 32,
      "horizontal-overflow": 24, "mobile-scale": 30, "responsive-missing-submit": 35,
    };
    const groups = Map.groupBy(findings.filter(f => f.severity !== "info"), f => f.category);
    for (const [category, items] of groups) {
      const count = counts[category] ?? items.length;
      const base = impact[category] ?? (items.some(f => f.severity === "error") ? 16 : 7);
      const points = Math.round(base * Math.log2(1 + count));
      const part = dimensions[dimension(category)];
      part.deductions.push({ category, count, points });
      part.score = Math.max(0, part.score - points);
    }
    const weighted = Math.round(Object.values(dimensions).reduce((sum, d) => sum + d.weight * d.score, 0) / 100);
    const cap = a.zIndex.blockedInteractive.some(b => b.blockedSubmit)
      ? { limit: 59, reason: "A form's only visible submit control is blocked." } : null;
    return { version: 2, score: Math.min(weighted, cap?.limit ?? 100), weighted, cap, dimensions };
  }

  // ─── Run ──────────────────────────────────────────────────

  const elements = collectElements();
  // Decorative mockups need no internal style review. Keep the full set for
  // hit testing and accessibility, including focusable controls and overlays.
  const contentElements = elements.filter(item => !item.el.closest('[inert], [aria-hidden="true"]'));
  const detectedCharts = detectCharts();

  const unverifiedContrast = [];
  const contrastCoverage = { maskedElements: 0, pairedElements: 0, fallbackElements: 0 };
  const baseAnalyses = {
    responsive: analyzeResponsiveLayout(contentElements),
    spacing: analyzeSpacing(elements),
    contrast: analyzeContrast(elements, unverifiedContrast, contrastCoverage),
    unverifiedContrast,
    alignment: analyzeSiblingAlignment(elements),
    gaps: analyzeRepeatedItemGaps(elements),
    truncation: analyzeTextTruncation(elements),
    zIndex: analyzeZIndex(elements),
    sectionSpacing: analyzeSectionSpacing(elements),
    icons: analyzeIconConsistency(),
    repeatedComponents: analyzeRepeatedComponents(contentElements),
    nestedScroll: analyzeNestedScrolling(elements),
    labels: analyzeFormLabels(elements),
    crampedPadding: analyzeCrampedPadding(contentElements),
    palette: analyzePalette(elements),
    charts: detectedCharts.map(({ el, ...chart }) => chart),
  };

  let page;
  function analyzeRegions(paint) {
    // A carousel or consent flow can replace controls between the normal
    // image and the text masks. Detached nodes no longer have live parents.
    const active = paint ? contentElements.filter(item => item.el.isConnected) : contentElements;
    // A modal can make an entire application inert while its columns
    // remain visible. Use the rendered geometry for the layout only.
    const layoutItems = elements.filter(item => item.el.isConnected && item.rect.right > 0 &&
      item.rect.left < innerWidth && item.rect.top < innerHeight && item.rect.bottom > 0);
    page = buildPageModel(active, detectedCharts.filter(item => item.el.isConnected), layoutItems, paint);
    const { model: pageModel, visualUnits, elementToComponent } = page;
    const { report: consistency, peers } = analyzeConsistency(active);
    const analyses = {
      ...baseAnalyses,
      crampedPadding: paint?.crampedPadding ?? baseAnalyses.crampedPadding,
      unverifiedPadding: paint?.unverifiedPadding ?? [],
      tapTargets: analyzeTapTargets(elements),
      structure: analyzePageStructure(pageModel),
      frequencies: measureFrequencies(active),
      visualHierarchy: analyzeVisualHierarchy(active),
      interactionClarity: analyzeInteractionClarity(active),
      breadcrumbs: analyzeBreadcrumbConsistency(),
      nestedPanels: analyzeNestedPanels(page.panels),
      adjacentPanels: analyzeAdjacentPanels(page.panels),
      roundedBorderSprawl: analyzeRoundedBorderSprawl(page.panels),
    };
    const findings = generateFindings(peers, elements, analyses, elementToComponent);
    const scoring = computeScore(findings, analyses);

    const result = {
      url: location.href,
      title: document.title,
      timestamp: new Date().toISOString(),
      score: scoring.score,
      scoring,
      contrastMethod: "dom-composited",
      contrastCoverage: { ...contrastCoverage, unverifiedElements: unverifiedContrast.length },
      totalElementsAnalyzed: elements.length,
      findings,
      consistency,
      analyses,
      pageModel,
      visualUnits,
      summary: {
        componentCounts: {},
        findingCounts: { error: 0, warn: 0, info: 0 },
      },
    };

    for (const u of pageModel.nodes) {
      if (u.id === pageModel.rootId) continue;
      result.summary.componentCounts[u.type] = (result.summary.componentCounts[u.type] || 0) + 1;
    }
    for (const f of findings) {
      result.summary.findingCounts[f.severity]++;
    }
    return result;
  }

  let result = analyzeRegions();

  // When loaded via script tag, expose result globally for test pages
  if (typeof window !== 'undefined') window.uxlyResult = result;

  // ─── Pixel-based contrast refinement ────────────────────────
  // Normal/clean screenshots provide the rendered glyph and exact background.
  // Black/white text renders provide a background-independent glyph mask, so
  // low-contrast foreground gradients cannot disappear from the sample set.

  if (typeof window !== 'undefined') {
    window.uxlyAddLayoutFindings = function(issues) {
      const report = window.uxlyResult;
      report.analyses.responsive.issues.push(...issues);
      report.findings.push(...issues);
      for (const issue of issues) report.summary.findingCounts[issue.severity]++;
      const order = { error: 0, warn: 1, info: 2 };
      report.findings.sort((a, b) => order[a.severity] - order[b.severity]);
      report.scoring = computeScore(report.findings, report.analyses);
      report.score = report.scoring.score;
    };

    const _savedTextStyles = new Map();
    // Track the original glyph content across all four captures. A ticking
    // counter can otherwise sample the background where a digit used to be.
    const originalText = new Map(elements.filter(item => hasDirectText(item.el))
      .map(item => [item.el, directTextSnapshot(item.el)]));
    const changedText = new Set();
    const capturedTextProperties = [
      "color", "text-shadow", "-webkit-text-fill-color", "text-decoration-color",
      "background-image", "background-color",
    ];

    window.uxlySetTextCaptureMode = function(mode) {
      if (!["clean", "black", "white"].includes(mode)) {
        throw new Error(`Unknown UXly text capture mode: ${mode}`);
      }
      if (_savedTextStyles.size === 0) {
        for (const item of elements) {
          if (!hasDirectText(item.el)) continue;
          const saved = {};
          for (const property of capturedTextProperties) {
            saved[property] = {
              value: item.el.style.getPropertyValue(property),
              priority: item.el.style.getPropertyPriority(property),
            };
          }
          const computed = getComputedStyle(item.el);
          saved.backgroundClippedText = computed.backgroundClip === "text" ||
            computed.webkitBackgroundClip === "text";
          _savedTextStyles.set(item.el, saved);
        }
      }

      const forcedColor = mode === "clean" ? "transparent" :
        mode === "black" ? "rgb(0, 0, 0)" : "rgb(255, 255, 255)";
      for (const [el, saved] of _savedTextStyles) {
        if (directTextSnapshot(el) !== originalText.get(el)) changedText.add(el);
        el.style.setProperty("color", forcedColor, "important");
        el.style.setProperty("text-shadow", "none", "important");
        el.style.setProperty("-webkit-text-fill-color", forcedColor, "important");
        el.style.setProperty("text-decoration-color", forcedColor, "important");
        if (saved.backgroundClippedText) {
          el.style.setProperty("background-image", "none", "important");
          el.style.setProperty("background-color", "transparent", "important");
        }
      }
      return _savedTextStyles.size;
    };

    window.uxlyHideText = function() {
      return window.uxlySetTextCaptureMode("clean");
    };

    window.uxlyMaskText = function(color) {
      return window.uxlySetTextCaptureMode(color);
    };

    window.uxlyRestoreText = function() {
      for (const [el, saved] of _savedTextStyles) {
        for (const property of capturedTextProperties) {
          const original = saved[property];
          if (original.value) el.style.setProperty(property, original.value, original.priority);
          else el.style.removeProperty(property);
        }
      }
      _savedTextStyles.clear();
    };

    window.uxlyCleanup = function({ removeElementIds = false } = {}) {
      window.uxlyRestoreText();
      let removedIds = 0;
      if (removeElementIds) {
        for (const el of _uxlyAssignedElements.keys()) {
          if (!el.isConnected || !el.hasAttribute("data-uxly-id")) continue;
          el.removeAttribute("data-uxly-id");
          removedIds++;
        }
      }
      return { removedIds };
    };

    async function screenshotCanvas(dataUrl) {
      // Decode the captured bytes locally. Loading an <img> data URL can
      // fail on pages that restrict the allowed sources of page images.
      const payload = dataUrl.slice(dataUrl.indexOf(",") + 1);
      const data = Uint8Array.fromBase64 ? Uint8Array.fromBase64(payload) :
        Uint8Array.from(atob(payload), ch => ch.charCodeAt(0));
      const img = await createImageBitmap(new Blob([data], { type: "image/png" }));
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);
      img.close();
      return { canvas, ctx, pixels: ctx.getImageData(0, 0, canvas.width, canvas.height).data };
    }

    // Ellipses are common. Compare the entire control, including icons and
    // secondary text, before warning that two different labels look alike.
    function analyzeIndistinguishableChoices(normal, clean) {
      if (!normal || normal.canvas.width !== clean.canvas.width ||
          normal.canvas.height !== clean.canvas.height) return [];
      const { width, height } = normal.canvas;
      const pixels = new Uint32Array(normal.pixels.buffer);
      const background = new Uint32Array(clean.pixels.buffer);
      const controls = 'a[href], button, [role="button"], [role="tab"]';
      const labels = new Map();
      for (const { el, styles, scrollWidth, clientWidth } of contentElements) {
        if (styles.textOverflow !== "ellipsis" || !["hidden", "clip"].includes(styles.overflowX) ||
            scrollWidth <= clientWidth + 1 || !el.isConnected) continue;
        // The text can be in a span even when the link itself clips it.
        const text = !originalText.has(el) && el.childElementCount === 1 ? el.firstElementChild : el;
        if (!originalText.has(text) || changedText.has(text) || directTextSnapshot(text) !== originalText.get(text)) continue;
        const owner = el.closest(controls);
        if (owner) labels.set(owner, text.innerText?.trim().replace(/\s+/g, " "));
      }
      if (labels.size < 2) return [];

      function crop({ el, rect: r }) {
        const current = roundRect(el.getBoundingClientRect());
        if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight ||
            ["left", "top", "right", "bottom"].some(edge => r[edge] !== current[edge]) ||
            !el.contains(document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2))) return null;
        const left = Math.round(r.left * width / innerWidth), top = Math.round(r.top * height / innerHeight);
        return { offset: top * width + left, w: Math.round(r.right * width / innerWidth) - left,
          h: Math.round(r.bottom * height / innerHeight) - top };
      }

      function sameRendering(a, b) {
        if (!a || !b || a.w !== b.w || a.h !== b.h) return false;
        let ink = 0;
        for (let y = 0; y < a.h; y++) {
          for (let x = 0; x < a.w; x++) {
            const i = a.offset + y * width + x, j = b.offset + y * width + x;
            if (pixels[i] !== pixels[j]) return false;
            // A pair of empty or obscured rectangles is not text evidence.
            if (pixels[i] !== background[i] && pixels[j] !== background[j]) ink++;
          }
        }
        return ink >= 12;
      }

      const issues = [];
      const choices = new Map(contentElements.filter(({ el }) => labels.get(el) &&
        !el.closest('[aria-disabled="true"]') && el.getClientRects().length === 1)
        .filter(isPointerTarget).map(item => [item.el, item]));
      for (const [el, peer] of choices) {
        const first = choices.get(el.previousElementSibling);
        if (!first || first.tag !== peer.tag || labels.get(first.el) === labels.get(el) ||
            (peer.tag === "a" && first.el.href === el.href) || !sameRendering(crop(first), crop(peer))) continue;
        const uxlyId = getUxlyId(first.el);
        issues.push({ category: "indistinguishable-choices", severity: "warn", selector: first.selector,
          uxlyId, componentId: page.elementToComponent[uxlyId], rect: first.rect, peerSelector: peer.selector,
          peerUxlyId: getUxlyId(el), peerRect: peer.rect,
          message: `Different labels on "${first.selector}" at (${first.rect.left}, ${first.rect.top}) and "${peer.selector}" at (${peer.rect.left}, ${peer.rect.top}) render identically after truncation. Keep the distinguishing text visible or allow wrapping.` });
      }
      return issues;
    }

    window.uxlyRefineWithScreenshots = async function(
      normalDataUrl, cleanDataUrl, blackMaskDataUrl, whiteMaskDataUrl
    ) {
      const clean = await screenshotCanvas(cleanDataUrl);
      const normal = normalDataUrl ? await screenshotCanvas(normalDataUrl) : null;
      const blackMask = blackMaskDataUrl ? await screenshotCanvas(blackMaskDataUrl) : null;
      const whiteMask = whiteMaskDataUrl ? await screenshotCanvas(whiteMaskDataUrl) : null;
      const hasGlyphMask = !!(normal && blackMask && whiteMask &&
        normal.canvas.width === clean.canvas.width &&
        normal.canvas.height === clean.canvas.height &&
        blackMask.canvas.width === clean.canvas.width &&
        blackMask.canvas.height === clean.canvas.height &&
        whiteMask.canvas.width === clean.canvas.width &&
        whiteMask.canvas.height === clean.canvas.height);

      const vw = window.innerWidth;
      const vh = window.innerHeight;
      // Resolve visual boundaries before scoring and attaching findings.
      const rails = detectPaintedRails(clean, vw, vh);
      const panels = paintedPanels(clean, vw, vh, normal);
      const stableText = el => !changedText.has(el) && directTextSnapshot(el) === originalText.get(el);
      const crampedPadding = hasGlyphMask ? measurePaintedPadding(elements, panels,
        normal, clean, blackMask, whiteMask, stableText) : baseAnalyses.crampedPadding;
      // Preserve offscreen layout candidates separately from measured issues.
      const unverifiedPadding = hasGlyphMask ? baseAnalyses.crampedPadding.filter(i => !i.textInViewport) : [];
      if (rails.length || panels.length || (hasGlyphMask && (crampedPadding.length || baseAnalyses.crampedPadding.length))) {
        result = analyzeRegions({ rails, panels, crampedPadding, unverifiedPadding });
      }
      const scaleX = clean.canvas.width / vw;
      const scaleY = clean.canvas.height / vh;

      function pixelAt(source, x, y) {
        const px = Math.max(0, Math.min(source.canvas.width - 1, Math.round(x * scaleX)));
        const py = Math.max(0, Math.min(source.canvas.height - 1, Math.round(y * scaleY)));
        const offset = (py * source.canvas.width + px) * 4;
        return { r: source.pixels[offset], g: source.pixels[offset + 1], b: source.pixels[offset + 2] };
      }

      function sampleBackground(rect) {
        const bgPixels = [];
        for (let row = 0; row < 3; row++) {
          for (let col = 0; col < 3; col++) {
            const x = rect.left + (rect.width * (col + 0.5)) / 3;
            const y = rect.top + (rect.height * (row + 0.5)) / 3;
            if (x >= 0 && y >= 0 && x < vw && y < vh) bgPixels.push(pixelAt(clean, x, y));
          }
        }
        if (bgPixels.length === 0) return null;
        bgPixels.sort((a, b) => relativeLuminance(a) - relativeLuminance(b));
        return bgPixels[Math.floor(bgPixels.length / 2)];
      }

      function sampleRenderedPair(el) {
        if (!normal) return null;
        const candidates = [];
        for (const rect of directTextRects(el)) {
          const left = Math.max(0, Math.floor(rect.left));
          const top = Math.max(0, Math.floor(rect.top));
          const right = Math.min(vw, Math.ceil(rect.right));
          const bottom = Math.min(vh, Math.ceil(rect.bottom));
          const area = Math.max(1, (right - left) * (bottom - top));
          const step = Math.max(1, Math.floor(Math.sqrt(area / 5000)));
          for (let y = top; y < bottom; y += step) {
            for (let x = left; x < right; x += step) {
              const fg = pixelAt(normal, x, y);
              const bg = pixelAt(clean, x, y);
              const difference = Math.hypot(fg.r - bg.r, fg.g - bg.g, fg.b - bg.b);
              let glyphSignal = difference;
              if (hasGlyphMask) {
                const black = pixelAt(blackMask, x, y);
                const white = pixelAt(whiteMask, x, y);
                glyphSignal = Math.hypot(white.r - black.r, white.g - black.g, white.b - black.b);
              }
              if (glyphSignal < 8) continue;
              candidates.push({ fg, bg, glyphSignal });
            }
          }
        }
        if (candidates.length === 0) return null;
        const maxSignal = candidates.reduce((max, candidate) => Math.max(max, candidate.glyphSignal), 0);
        // Measure solid glyph interiors, not anti-aliased edge pixels. With the
        // black/white mask this threshold is independent of foreground contrast.
        // Even 90% coverage can turn a passing color into an apparent failure.
        // With a mask, compare all peak-coverage pixels, including those where
        // foreground and background match. Without one, keep the wider sample.
        const interiorThreshold = hasGlyphMask ? 1 : 0.9;
        let worst = null;
        for (const { fg, bg, glyphSignal } of candidates) {
          if (glyphSignal < maxSignal * interiorThreshold) continue;
          const ratio = contrastRatio(relativeLuminance(fg), relativeLuminance(bg));
          if (!worst || ratio < worst.ratio) worst = { fg, bg, ratio };
        }
        return worst;
      }

      const newContrast = [];
      const unverifiedContrast = [];
      let pairedElements = 0;
      let maskedElements = 0;
      let fallbackElements = 0;
      for (const item of elements) {
        if (!hasDirectText(item.el)) continue;
        if (item.el.closest('[aria-hidden="true"]')) continue;
        const visibleText = item.el.textContent.trim();
        if (!visibleText) continue;
        if (item.rect.width < 2 || item.rect.height < 2) continue;

        const inViewport = item.rect.bottom > 0 && item.rect.top < vh &&
          item.rect.right > 0 && item.rect.left < vw;
        if (!item.el.isConnected || !stableText(item.el)) {
          unverifiedContrast.push(item.selector);
          continue;
        }
        let pair = inViewport ? sampleRenderedPair(item.el) : null;
        let fg, bg, source;
        if (pair) {
          ({ fg, bg } = pair);
          // On changing backgrounds, the strongest mask pixel may not be
          // text at all. Preserve same-color text when its CSS agrees.
          if (hasGlyphMask && colorDistance(fg, bg) < 6) {
            const expected = getEffectiveTextColor(item.el, bg);
            if (expected && colorDistance(expected, fg) > 60 && getComputedStyle(item.el).backgroundClip !== "text") {
              unverifiedContrast.push(item.selector);
              continue;
            }
          }
          source = hasGlyphMask ? "masked-pixel" : "paired-pixel";
          pairedElements++;
          if (hasGlyphMask) maskedElements++;
        } else {
          bg = inViewport ? sampleBackground(item.rect) : getEffectiveBackgroundColor(item.el);
          fg = bg && getEffectiveTextColor(item.el, bg);
          if (!fg) {
            unverifiedContrast.push(item.selector);
            continue;
          }
          source = inViewport ? "background-pixel-css-foreground" : "dom-composited-offscreen";
          fallbackElements++;
        }

        const ratio = contrastRatio(relativeLuminance(fg), relativeLuminance(bg));
        const isLarge = isLargeText(item.styles);
        const required = isLarge ? 3 : 4.5;

        if (ratio < required) {
          newContrast.push({
            selector: item.selector, tag: item.tag, uxlyId: getUxlyId(item.el),
            fontSize: item.styles.fontSize, fontWeight: item.styles.fontWeight,
            fgColor: `rgb(${Math.round(fg.r)}, ${Math.round(fg.g)}, ${Math.round(fg.b)})`,
            cssFgColor: item.styles.color,
            bgColor: `rgb(${Math.round(bg.r)}, ${Math.round(bg.g)}, ${Math.round(bg.b)})`,
            bgSource: source,
            ratio: Math.round(ratio * 100) / 100, required, isLarge,
          });
        }
      }

      const refinedFindings = result.findings.filter(f => f.category !== "low-contrast" && f.category !== "contrast-unverified");
      const choices = analyzeIndistinguishableChoices(normal, clean);
      appendInteractionFindings(refinedFindings, choices);
      reportUnverifiedContrast(refinedFindings, unverifiedContrast);
      const palette = result.analyses.palette;

      for (const c of newContrast.slice(0, 5)) {
        let suggestion = "";
        if (palette && palette.roleHues && palette.shadeScales) {
          const fgRgb = parseColor(c.fgColor);
          const bgRgb = parseColor(c.bgColor);
          if (fgRgb && bgRgb) {
            const fgOklch = rgbToOklch(fgRgb.r, fgRgb.g, fgRgb.b);
            const bgOklch = rgbToOklch(bgRgb.r, bgRgb.g, bgRgb.b);
            let matchRole = null, matchDist = Infinity, fixTarget = "fg";
            for (const rh of palette.roleHues) {
              const dFg = hueDist(fgOklch[2], rh.hue);
              const dBg = hueDist(bgOklch[2], rh.hue);
              if (dFg < matchDist) { matchDist = dFg; matchRole = rh.role; fixTarget = "fg"; }
              if (dBg < matchDist) { matchDist = dBg; matchRole = rh.role; fixTarget = "bg"; }
            }
            if (matchRole && matchDist < 40 && palette.shadeScales[matchRole]) {
              const shades = palette.shadeScales[matchRole].map(s => ({ shade: s.shade, L: s.L, C: s.C, H: s.H }));
              const targetRgb = fixTarget === "bg" ? fgRgb : bgRgb;
              const fix = findContrastingShade(shades, targetRgb, c.required);
              if (fix) {
                suggestion = ` Try ${matchRole}-${fix.shade} (${fix.hex}) as ${fixTarget === "bg" ? "background" : "text color"} (${fix.ratio}:1 contrast).`;
              }
            }
          }
        }
        refinedFindings.push({
          severity: "error", category: "low-contrast", uxlyId: c.uxlyId, componentId: page.elementToComponent[c.uxlyId],
          message: `"${c.selector}" has contrast ratio ${c.ratio}:1 (requires ${c.required}:1 for ${c.isLarge ? "large" : "normal"} text). Foreground: ${c.fgColor}, background: ${c.bgColor} (${c.bgSource}).${suggestion || " Increase the contrast to meet WCAG AA."}`,
        });
      }
      if (newContrast.length > 5) {
        refinedFindings.push({
          severity: "error", category: "low-contrast",
          message: `${newContrast.length - 5} more elements fail WCAG AA contrast requirements.`,
        });
      }

      const severityOrder = { error: 0, warn: 1, info: 2 };
      refinedFindings.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);

      // Update counts and score
      const findingCounts = { error: 0, warn: 0, info: 0 };
      for (const f of refinedFindings) findingCounts[f.severity]++;

      const refinedAnalyses = { ...result.analyses, contrast: newContrast, unverifiedContrast,
        interactionClarity: { issues: [...result.analyses.interactionClarity.issues, ...choices] } };
      const scoring = computeScore(refinedFindings, refinedAnalyses);
      const refined = {
        ...result,
        findings: refinedFindings,
        summary: { ...result.summary, findingCounts },
        analyses: refinedAnalyses,
        contrastMethod: normal ?
          (hasGlyphMask ? "masked-pixel-visible-viewport" : "paired-pixel-visible-viewport") :
          "background-pixel-visible-viewport",
        contrastCoverage: { maskedElements, pairedElements, fallbackElements, unverifiedElements: unverifiedContrast.length },
        score: scoring.score,
        scoring,
      };

      window.uxlyResult = refined;
      return refined;
    };

    // Backwards-compatible single-image entry point for external callers.
    window.uxlyRefineWithScreenshot = function(cleanDataUrl) {
      return window.uxlyRefineWithScreenshots(null, cleanDataUrl);
    };
  }

  return result;
})();
