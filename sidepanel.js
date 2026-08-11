(function () {
  "use strict";

  let analysisResult = null;

  function countComponents(units) {
    let count = 0;
    for (const u of units) {
      count++;
      if (u.children) count += countComponents(u.children);
    }
    return count;
  }

  const btnAnalyze = document.getElementById("btn-analyze");
  const btnExport = document.getElementById("btn-export");
  const btnClear = document.getElementById("btn-clear");
  const statusEl = document.getElementById("status");
  const tabs = document.querySelectorAll(".tab");
  const tabContents = document.querySelectorAll(".tab-content");
  let lastVisibleTabCaptureAt = 0;

  async function captureVisibleTabPaced(windowId) {
    const callsPerSecond = chrome.tabs.MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND || 2;
    const minimumInterval = Math.ceil(1000 / callsPerSecond) + 25;
    const remainingDelay = lastVisibleTabCaptureAt + minimumInterval - Date.now();
    if (remainingDelay > 0) {
      await new Promise((resolve) => setTimeout(resolve, remainingDelay));
    }
    const screenshot = await chrome.tabs.captureVisibleTab(windowId, { format: "png" });
    lastVisibleTabCaptureAt = Date.now();
    return screenshot;
  }

  // ─── Tabs ──────────────────────────────────────────────────

  tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      tabs.forEach((t) => t.classList.remove("active"));
      tabContents.forEach((tc) => tc.classList.remove("active"));
      tab.classList.add("active");
      document.getElementById("tab-" + tab.dataset.tab).classList.add("active");
    });
  });

  // ─── Analyze ───────────────────────────────────────────────

  btnAnalyze.addEventListener("click", async () => {
    btnAnalyze.disabled = true;
    btnAnalyze.classList.add("analyzing");
    setStatus("Analyzing...", "");

    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab) throw new Error("No active tab found.");

      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ["content.js"],
      });

      if (!result) throw new Error("Analysis returned no data. The page might block content scripts.");

      let refinedResult = result;
      let textHidden = false;
      let normalScreenshot = null;
      let cleanScreenshot = null;
      let blackMaskScreenshot = null;
      let whiteMaskScreenshot = null;
      try {
        normalScreenshot = await captureVisibleTabPaced(tab.windowId);

        const [{ result: hiddenTextCount }] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: () => window.uxlySetTextCaptureMode?.("clean") ?? 0,
        });
        textHidden = hiddenTextCount > 0;

        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: () => new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve))
          ),
        });
        cleanScreenshot = await captureVisibleTabPaced(tab.windowId);

        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: () => window.uxlySetTextCaptureMode?.("black"),
        });
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: () => new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve))
          ),
        });
        blackMaskScreenshot = await captureVisibleTabPaced(tab.windowId);

        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: () => window.uxlySetTextCaptureMode?.("white"),
        });
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: () => new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve))
          ),
        });
        whiteMaskScreenshot = await captureVisibleTabPaced(tab.windowId);
      } catch (screenshotError) {
        console.warn("UXly screenshot contrast refinement unavailable:", screenshotError);
        refinedResult = {
          ...result,
          contrastRefinementError: screenshotError.message,
        };
      } finally {
        if (textHidden) {
          await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: () => window.uxlyRestoreText?.(),
          }).catch((restoreError) => {
            console.error("UXly could not restore page text:", restoreError);
          });
        }
      }

      if (normalScreenshot && cleanScreenshot && blackMaskScreenshot && whiteMaskScreenshot) {
        try {
          const [{ result: screenshotResult }] = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: (normal, clean, blackMask, whiteMask) =>
              window.uxlyRefineWithScreenshots(normal, clean, blackMask, whiteMask),
            args: [normalScreenshot, cleanScreenshot, blackMaskScreenshot, whiteMaskScreenshot],
          });
          if (screenshotResult) refinedResult = screenshotResult;
        } catch (refinementError) {
          console.warn("UXly could not analyze captured pixels:", refinementError);
          refinedResult = {
            ...result,
            contrastRefinementError: refinementError.message,
          };
        }
      }

      analysisResult = refinedResult;
      renderAll(refinedResult);
      btnExport.disabled = false;
      btnClear.disabled = false;
      const fc = refinedResult.summary.findingCounts || {};
      const contrastLabel = refinedResult.contrastMethod?.includes("pixel") ? "pixels" : "DOM";
      statusEl.title = refinedResult.contrastMethod || "";
      setStatus(
        `${refinedResult.score}/100  \u2022  ${fc.error || 0}E ${fc.warn || 0}W ${fc.info || 0}I  \u2022  ${countComponents(refinedResult.visualUnits)} components  \u2022  ${contrastLabel}`,
        refinedResult.score >= 80 ? "success" : ""
      );
    } catch (err) {
      setStatus("Error: " + err.message, "error");
    } finally {
      btnAnalyze.disabled = false;
      btnAnalyze.classList.remove("analyzing");
    }
  });

  // ─── Export ────────────────────────────────────────────────

  btnExport.addEventListener("click", () => {
    if (!analysisResult) return;
    const blob = new Blob([JSON.stringify(analysisResult, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `uxly-report-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  });

  // ─── Clear ─────────────────────────────────────────────────

  btnClear.addEventListener("click", async () => {
    analysisResult = null;
    btnExport.disabled = true;
    btnClear.disabled = true;
    document.getElementById("findings-content").innerHTML = '<div class="empty-state"><p>Analyze a page to inspect its UI consistency</p></div>';
    document.getElementById("consistency-content").innerHTML = '<div class="empty-state"><p>No data yet</p></div>';
    document.getElementById("components-content").innerHTML = '<div class="empty-state"><p>No data yet</p></div>';
    document.getElementById("json-content").textContent = "No data yet.";
    setStatus("", "");

    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab) {
        chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: () => document.querySelectorAll("[data-uxly-highlight]").forEach((el) => el.remove()),
        });
      }
    } catch (_) {}
  });

  // ─── Helpers ───────────────────────────────────────────────

  function setStatus(msg, cls) {
    statusEl.textContent = msg;
    statusEl.className = "status" + (cls ? " " + cls : "");
  }

  function esc(str) {
    const d = document.createElement("div");
    d.textContent = str;
    return d.innerHTML;
  }

  function scoreRingSVG(score) {
    const r = 50;
    const circ = 2 * Math.PI * r;
    const offset = circ * (1 - score / 100);
    const cls = score >= 80 ? "good" : score >= 50 ? "warn" : "bad";
    return `
      <div class="score-ring-container">
        <div class="score-ring">
          <svg viewBox="0 0 120 120">
            <circle class="score-ring-bg" cx="60" cy="60" r="${r}"/>
            <circle class="score-ring-fill ${cls}" cx="60" cy="60" r="${r}"
              stroke-dasharray="${circ}" stroke-dashoffset="${offset}"/>
          </svg>
          <div class="score-ring-value">
            <span class="score-number ${cls}">${score}</span>
            <span class="score-label">Score</span>
          </div>
        </div>
      </div>`;
  }

  // ─── Render Findings ──────────────────────────────────────

  function renderFindings(data) {
    const container = document.getElementById("findings-content");
    const findings = data.findings || [];

    if (findings.length === 0) {
      container.innerHTML = '<div class="empty-state"><p>No issues found \u2014 the page looks consistent</p></div>';
      return;
    }

    const counts = data.summary.findingCounts || { error: 0, warn: 0, info: 0 };

    let html = scoreRingSVG(data.score);

    html += `
      <div class="severity-counters">
        <div class="sev-counter">
          <div class="sev-counter-value error">${counts.error}</div>
          <div class="sev-counter-label">Errors</div>
        </div>
        <div class="sev-counter">
          <div class="sev-counter-value warn">${counts.warn}</div>
          <div class="sev-counter-label">Warnings</div>
        </div>
        <div class="sev-counter">
          <div class="sev-counter-value info">${counts.info}</div>
          <div class="sev-counter-label">Info</div>
        </div>
      </div>
    `;

    // Build uxlyId → component lookup from visual units
    const componentById = {};
    (function indexUnits(units) {
      for (const u of units) {
        if (u.uxlyId) componentById[u.uxlyId] = u;
        if (u.children) indexUnits(u.children);
      }
    })(data.visualUnits || []);

    for (const f of findings) {
      const comp = f.componentId ? componentById[f.componentId] : null;
      html += `<div class="finding-card ${f.severity}">
        <div class="finding-header">
          <span class="finding-severity">${f.severity}</span>
          <span class="finding-category">${esc(f.category)}</span>
        </div>
        <div class="finding-message">${esc(f.message)}</div>
        ${comp ? `<div class="finding-component" data-uxly-id="${esc(f.componentId)}"><span class="finding-component-icon">\u25CB</span> ${esc(comp.type)} <span class="finding-component-selector">${esc(comp.selector)}</span></div>` : ""}
      </div>`;
    }

    container.innerHTML = html;

    // Click component link → scroll to & highlight on page
    container.querySelectorAll(".finding-component").forEach((el) => {
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        const uxlyId = el.dataset.uxlyId;
        const comp = componentById[uxlyId];
        if (comp) highlightComponent(comp);
      });
    });
  }

  // ─── Render Consistency ────────────────────────────────────

  function renderConsistency(data) {
    const container = document.getElementById("consistency-content");

    if (Object.keys(data.consistency).length === 0) {
      container.innerHTML = '<div class="empty-state"><p>Not enough elements to compare</p></div>';
      return;
    }

    let html = "";

    for (const [role, group] of Object.entries(data.consistency)) {
      html += `<div class="consistency-group">`;
      html += `<div class="group-header">
        <span class="severity-dot ${group.severity}"></span>
        ${esc(role)}
        <span class="group-meta">${group.elementCount} el, ${group.inconsistentCount} issues</span>
      </div>`;

      for (const [prop, info] of Object.entries(group.properties)) {
        if (info.isConsistent) continue;

        html += `<div class="prop-group">`;
        html += `<div class="prop-name">${esc(prop)}</div>`;
        html += `<ul class="variant-list">`;
        for (const v of info.variants) {
          const isColor = prop.toLowerCase().includes("color");
          const swatch = isColor
            ? `<span class="color-swatch" style="background:${esc(v.value)}"></span>`
            : "";
          const isDominant = v.value === info.dominant;
          html += `<li class="variant-item">
            <span class="variant-count">${v.count}x</span>
            ${swatch}
            <span class="variant-value${isDominant ? "" : " outlier"}">${esc(v.value)}</span>
          </li>`;
        }
        html += `</ul></div>`;
      }

      html += `</div>`;
    }

    container.innerHTML = html;
  }

  // ─── Render Components ─────────────────────────────────────

  function renderComponents(data) {
    const container = document.getElementById("components-content");

    if (data.visualUnits.length === 0) {
      container.innerHTML = '<div class="empty-state"><p>No visual units detected</p></div>';
      return;
    }

    // Count findings per component (including children's findings)
    const findingsByComponent = {};
    for (const f of (data.findings || [])) {
      if (f.componentId) {
        if (!findingsByComponent[f.componentId]) findingsByComponent[f.componentId] = { error: 0, warn: 0, info: 0, total: 0 };
        findingsByComponent[f.componentId][f.severity]++;
        findingsByComponent[f.componentId].total++;
      }
    }

    function findingsBadge(uxlyId) {
      const fc = findingsByComponent[uxlyId];
      if (!fc || fc.total === 0) return "";
      const parts = [];
      if (fc.error) parts.push(`<span class="finding-severity error">${fc.error}E</span>`);
      if (fc.warn) parts.push(`<span class="finding-severity warn">${fc.warn}W</span>`);
      return parts.length ? ` \u2022 ${parts.join(" ")}` : "";
    }

    // Build a flat lookup so click handlers can find any unit by path
    const unitLookup = [];

    function registerUnit(unit) {
      const id = unitLookup.length;
      unitLookup.push(unit);
      return id;
    }

    function renderChildrenList(children, depth) {
      let html = `<div class="component-children-list" style="margin-left:${depth * 12}px">`;
      for (const c of children) {
        const uid = registerUnit(c);
        const hasKids = c.children && c.children.length > 0;
        const own = c.ownMemberCount ?? c.memberCount;
        const badge = findingsBadge(c.uxlyId);
        html += `<div class="component-child" data-uid="${uid}"${c.uxlyId ? ` data-cid="${c.uxlyId}"` : ""}>
          <span class="child-type">${esc(c.type)}</span>
          <span class="child-selector">${esc(c.selector)}</span>
          <span class="child-details">${c.rect.width}\u00d7${c.rect.height} \u2022 ${own} own${hasKids ? ` \u2022 ${c.children.length} sub` : ""}${badge}</span>
        </div>`;
        if (hasKids) {
          html += renderChildrenList(c.children, depth + 1);
        }
      }
      html += `</div>`;
      return html;
    }

    let html = "";
    for (let i = 0; i < data.visualUnits.length; i++) {
      const u = data.visualUnits[i];
      const uid = registerUnit(u);
      const hasChildren = u.children && u.children.length > 0;
      const badge = findingsBadge(u.uxlyId);
      html += `<div class="component-item" data-uid="${uid}"${u.uxlyId ? ` data-cid="${u.uxlyId}"` : ""}>
        <div class="component-type">${esc(u.type)}</div>
        <div class="component-selector">${esc(u.selector)}</div>
        <div class="component-details">${u.rect.width}\u00d7${u.rect.height}  \u2022  (${u.rect.left}, ${u.rect.top})</div>
        <div class="component-children">${u.ownMemberCount ?? u.memberCount} own element${(u.ownMemberCount ?? u.memberCount) !== 1 ? "s" : ""} \u2022 ${u.memberCount} total${hasChildren ? ` \u2022 ${u.children.length} sub-component${u.children.length > 1 ? "s" : ""}` : ""}${badge}</div>
      </div>`;

      if (hasChildren) {
        html += renderChildrenList(u.children, 1);
      }
    }

    container.innerHTML = html;

    container.querySelectorAll("[data-uid]").forEach((item) => {
      item.addEventListener("click", (e) => {
        e.stopPropagation();
        const uid = parseInt(item.dataset.uid, 10);
        highlightComponent(unitLookup[uid]);
      });
    });
  }

  // ─── Highlight on page ─────────────────────────────────────

  async function highlightComponent(unit) {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab) return;

      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: (uxlyId, fallbackRect, label) => {
          document.querySelectorAll("[data-uxly-highlight]").forEach((el) => el.remove());

          // Find element by unique data-uxly-id stamped during analysis
          let rect = fallbackRect;
          const el = uxlyId ? document.querySelector(`[data-uxly-id="${uxlyId}"]`) : null;
          if (el) {
            el.scrollIntoView({ behavior: "instant", block: "center", inline: "nearest" });
            const live = el.getBoundingClientRect();
            rect = { top: live.top, left: live.left, width: live.width, height: live.height };
          }

          const overlay = document.createElement("div");
          overlay.setAttribute("data-uxly-highlight", "true");
          overlay.style.cssText = `
            position: fixed;
            top: ${rect.top}px; left: ${rect.left}px;
            width: ${rect.width}px; height: ${rect.height}px;
            border: 2px solid #8b7cf0;
            background: rgba(139, 124, 240, 0.08);
            z-index: 2147483647;
            pointer-events: none;
            border-radius: 4px;
            box-shadow: 0 0 16px rgba(139, 124, 240, 0.2);
          `;

          const labelEl = document.createElement("div");
          labelEl.style.cssText = `
            position: absolute;
            top: -22px; left: 0;
            background: #8b7cf0;
            color: #fff;
            font-size: 10px;
            font-family: -apple-system, system-ui, sans-serif;
            padding: 2px 8px;
            border-radius: 4px;
            white-space: nowrap;
            font-weight: 700;
            letter-spacing: 0.02em;
          `;
          labelEl.textContent = label;
          overlay.appendChild(labelEl);
          document.body.appendChild(overlay);

          setTimeout(() => overlay.remove(), 3000);
        },
        args: [unit.uxlyId || "", unit.rect, unit.type],
      });
    } catch (_) {}
  }

  // ─── Render JSON ───────────────────────────────────────────

  function renderJson(data) {
    document.getElementById("json-content").textContent = JSON.stringify(data, null, 2);
  }

  // ─── Render All ────────────────────────────────────────────

  function renderAll(data) {
    renderFindings(data);
    renderConsistency(data);
    renderComponents(data);
    renderJson(data);
  }
})();
