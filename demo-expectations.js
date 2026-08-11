(function defineDemoExpectations() {
  "use strict";

  const bad = (id, label, allOf) => ({ id, kind: "bad", label, allOf, noneOf: [] });
  const good = (id, label, noneOf) => ({ id, kind: "good", label, allOf: [], noneOf });

  // This is the reviewable contract for test-patterns.html. Each case is run in
  // isolation by scripts/test-demo.mjs, so a global finding cannot accidentally
  // make an unrelated example pass.
  window.UXLY_DEMO_CASES = [
    bad("tokens", null, ["palette-suggestion", "surface-step-consistency", "surface-hue-drift"]),
    bad("bad-01", "BAD: Inconsistent buttons", ["component-inconsistency"]),
    bad("bad-02", "BAD: Low contrast text", ["low-contrast"]),
    bad("bad-03", "BAD: Misaligned cards", ["misaligned-siblings"]),
    bad("bad-04", "BAD: Inconsistent H2s", ["heading-inconsistency"]),
    bad("bad-05", "BAD: Unlabeled form inputs", ["missing-label"]),
    bad("bad-06", "BAD: Nested panels", ["nested-panel"]),
    bad("bad-07", "BAD: Nested scroll containers", ["nested-scroll"]),
    bad("bad-08", "BAD: Inconsistent spacing", ["inconsistent-gap"]),
    bad("bad-09", "BAD: Silently clipped text", ["text-clipped"]),
    bad("bad-10", "BAD: Tiny 18px tap targets", ["tiny-tap-target"]),
    bad("bad-11", "BAD: Many different border radii", ["component-inconsistency"]),
    bad("bad-12", "BAD: Button blocked by z-index overlay", ["blocked-interactive"]),
    bad("bad-13", "BAD: Cramped heading + body text", ["cramped-text"]),
    bad("bad-14", "BAD: Text cramped against panel borders", ["cramped-padding"]),
    bad("bad-15", "BAD: Adjacent content blocks nearly touching", ["adjacent-panels"]),
    bad("bad-16", "BAD: Tight line-height on multi-line text", ["tight-line-height"]),
    bad("bad-17", "BAD: Extremely long lines of text", ["line-too-long"]),
    bad("bad-18", "BAD: Cramped info banner", ["cramped-padding"]),
    bad("bad-19", "BAD: Inconsistent icon sizes in same row", ["inconsistent-icon-size"]),
    bad("bad-20", "BAD: Icons misaligned with their text labels", ["misaligned-icon"]),
    bad("bad-21", "BAD: Inconsistent icon sizes in a grid", ["inconsistent-icon-size"]),
    bad("bad-22", "BAD: Icon+text buttons, icons misaligned", ["misaligned-icon"]),
    bad("bad-23", "BAD: Icon+text+subtext buttons, various alignment issues", ["component-inconsistency"]),
    bad("bad-24", "BAD: Action bar — buttons with different heights/padding", ["component-inconsistency"]),
    bad("bad-25", "BAD: Inconsistent badges — mixed sizes, padding, radii", ["component-inconsistency"]),
    bad("bad-26", "BAD: Mixed avatar sizes, fonts, spacing", ["component-inconsistency"]),
    bad("bad-27", "BAD: Inconsistent alerts — mixed padding, icon sizes, font sizes", ["component-inconsistency"]),
    bad("bad-28", "BAD: Mixed separators, sizes, weights", ["breadcrumb-inconsistency"]),
    bad("bad-29", "BAD: Mixed list item styles — icons, spacing, fonts", ["component-inconsistency"]),
    bad("bad-30", "BAD: Mixed card styles — padding, image heights, typography", ["component-inconsistency"]),
    bad("bad-31", "BAD: Mixed tab heights, padding, fonts", ["component-inconsistency"]),
    bad("bad-32", "BAD: Mixed step circle sizes, fonts, spacing", ["component-inconsistency"]),
    bad("bad-33", "BAD: Poor contrast on stacked semi-transparent layers", ["low-contrast"]),
    bad("bad-34", "BAD: Cramped empty state with poor hierarchy", ["low-contrast"]),
    bad("bad-35", "BAD: Inconsistent dropdown — mixed padding, icon sizes, fonts", ["component-inconsistency"]),
    bad("bad-36", "BAD: Foreground gradient disappears into background gradient", ["low-contrast"]),
    bad("bad-37", "BAD: Near-identical button colors", ["near-miss-color"]),
    bad("bad-38", "BAD: Unconstrained color sprawl", ["color-sprawl"]),

    good("good-buttons", "GOOD: Consistent buttons", ["component-inconsistency"]),
    good("good-form", "GOOD: Labeled form", ["missing-label"]),
    good("good-padding", "GOOD: Properly padded panels", ["cramped-padding"]),
    good("good-icon-buttons", "GOOD: Consistent icon buttons (all 16px)", ["inconsistent-icon-size", "misaligned-icon"]),
    good("good-icon-nav", "GOOD: Consistent icon nav (all 16px, aligned)", ["inconsistent-icon-size", "misaligned-icon"]),
    good("good-compound", "GOOD: Icon+text buttons, vertically centered", ["component-inconsistency", "misaligned-icon"]),
    good("good-rich", "GOOD: Icon+text+subtext buttons, aligned", ["component-inconsistency", "misaligned-icon"]),
    good("good-badges", "GOOD: Consistent status badges", ["component-inconsistency"]),
    good("good-avatars", "GOOD: Consistent avatar + name list", ["component-inconsistency"]),
    good("good-alerts", "GOOD: Consistent alert banners", ["component-inconsistency", "misaligned-icon"]),
    good("good-breadcrumbs", "GOOD: Consistent breadcrumbs", ["breadcrumb-inconsistency"]),
    good("good-list", "GOOD: Consistent list items with icons", ["component-inconsistency", "inconsistent-icon-size"]),
    good("good-products", "GOOD: Consistent product cards", ["component-inconsistency"]),
    good("good-tabs", "GOOD: Consistent tab bar", ["component-inconsistency"]),
    good("good-stepper", "GOOD: Consistent stepper/progress", ["component-inconsistency"]),
    good("good-layers", "GOOD: Readable text on stacked transparent layers", ["low-contrast"]),
    good("good-empty", "GOOD: Consistent empty state", ["low-contrast", "cramped-padding"]),
    good("good-dropdown", "GOOD: Consistent dropdown items", ["component-inconsistency", "inconsistent-icon-size"]),
  ];

  window.uxlyPrepareDemoCase = function uxlyPrepareDemoCase() {
    const caseId = new URLSearchParams(location.search).get("case");
    if (!caseId) return;

    const definition = window.UXLY_DEMO_CASES.find((entry) => entry.id === caseId);
    if (!definition) throw new Error(`Unknown UXly demo case: ${caseId}`);

    document.querySelector(".good-header")?.remove();
    document.querySelector(".good-sidebar")?.remove();
    document.querySelector(".good-footer")?.remove();

    const main = document.querySelector(".main-content");
    main.style.width = "900px";
    main.style.maxWidth = "900px";
    main.style.minHeight = "400px";

    const labels = [...main.querySelectorAll(":scope > .section-label")];
    for (const label of labels) {
      const isSelected = definition.label && label.textContent.trim() === definition.label;
      let sibling = label.nextElementSibling;
      label.remove();
      while (sibling && !sibling.classList.contains("section-label")) {
        const next = sibling.nextElementSibling;
        if (!isSelected) sibling.remove();
        sibling = next;
      }
    }

    document.documentElement.dataset.uxlyDemoCase = caseId;
  };
})();
