<img src="assets/images/header.png" width="100%" alt="UXly — UI Consistency Inspector" />

# UXly — UI Consistency Inspector

A command-line UI consistency analyzer for humans, agents, and CI. UXly renders pages in Chromium and scans live DOM elements, computed styles, CSS variables, layout geometry, and captured pixels to surface visual defects that are hard to catch by eye.

## Agent and CLI usage

UXly requires Node.js 22 or newer and a Chromium-family browser. It automatically
finds Playwright-installed Chromium builds and common Chrome/Chromium locations;
set `CHROME_PATH` or pass `--chrome` when the executable lives elsewhere.

```bash
./bin/uxly.mjs --help
./bin/uxly.mjs analyze http://localhost:5173 --json
./bin/uxly.mjs analyze http://localhost:5173 --output .uxly/report.json --fail-on error
```

The package also exposes an `uxly` binary, so a local global installation is
optional:

```bash
npm install -g .
uxly analyze https://example.com --json
```

To inspect a tab in an existing Chromium instance with remote debugging enabled:

```bash
uxly analyze --cdp http://localhost:9222 --target localhost --json
```

Use `uxly analyze --help` for the complete, agent-readable contract. JSON is
written only to stdout; operational errors go to stderr. The result includes
`schemaVersion`, `uxlyVersion`, the normal UXly analysis, capture method and
coverage, viewport, and elapsed time. Exit code `1` means a requested `--fail-on`
threshold was reached; operational and usage failures return `2`.

## Feature Groups

UXly keeps a page-wide style inventory in `consistency`. Its findings compare
siblings and corresponding elements in repeated wrappers. A hero, pricing
card and footer can each have their own typography. Decorative mockups marked
`aria-hidden` or `inert` are excluded from style comparisons. The scanner still
checks overlays and focusable controls.

### Color & Palette

Detects color system issues across CSS variables and computed styles.

| Check | Severity | Description |
|---|---|---|
| `near-miss-color` | error | Two colors differ by < 5% — likely an unintentional mismatch |
| `similar-color` | warn | Two colors are very close but not identical within a component group |
| `too-many-colors` | warn | A style property (e.g. `backgroundColor`) has too many distinct values across a component type |
| `color-sprawl` | warn | The page uses an excessive number of distinct colors overall |
| `palette-detected` | info | Reports the detected color palette, source (CSS vars or DOM), and best-matching color wheel strategy |
| `palette-harmony` | warn | Active brand tokens fit no standard harmony well. Monochromatic palettes are supported and semantic status colors are excluded |
| `palette-suggestion` | warn/info | Suggests adjusted hex values to better align colors to the detected strategy |
| `palette-shades` | info | Generated Tailwind-scale shade ramps (50–950) for each palette color |

### Surface & Background Layers

Analyzes CSS custom properties for background/surface tokens (`--bg-*`, `--surface-*`, `--paper`, `--canvas`, `--muted`, `--card`, `--elevated`, `--layer-*`, etc.) and checks lightness progression.

| Check | Severity | Description |
|---|---|---|
| `surface-layers` | info | Lists all detected surface/bg tokens sorted by actual OKLCH lightness |
| `surface-step-consistency` | warn | Lightness gaps between consecutive layers are uneven — creates an unpredictable elevation system |
| `surface-suggestion` | info | Suggests evenly-spaced lightness values across the detected range |
| `surface-hue-drift` | warn | Surface layers shift in hue — e.g. some are warm, others are cool-tinted |

### Contrast & Accessibility

WCAG 2.1 AA compliance checks with palette-aware fix suggestions. The CLI
captures the visible viewport normally, without text, with black text,
and with white text. Normal/clean pixels provide the rendered foreground and
fully composited background. Black/white pixels provide a background-independent
glyph mask, so even foreground gradients that disappear into background gradients
are measured. This also covers opacity, images, filters, and stacked layers.

| Check | Severity | Description |
|---|---|---|
| `low-contrast` | error | Text fails WCAG AA contrast ratio (4.5:1 for normal text, 3:1 for large text). Suggests specific palette shades that pass |
| `missing-label` | error | Form input (`<input>`, `<select>`, `<textarea>`) has no accessible label (no `<label>`, `aria-label`, `aria-labelledby`, or `title`) |
| `contrast-unverified` | info | Text needs rendered pixels to assess a background image, gradient or unknown fill. Selectors are in `analyses.unverifiedContrast` |
| `tiny-tap-target` | warn | An interactive target is under 24px in either dimension and lacks surrounding space |
| `crowded-tap-targets` | info | Adjacent interactive elements are less than 8px apart |

### Typography

Detects inconsistencies and readability issues in text rendering.

| Check | Severity | Description |
|---|---|---|
| `heading-inconsistency` | error | Peer headings at the same level differ in size, weight or color |
| `mixed-fonts` | warn | Multiple font families are used where consistency is expected |
| `cramped-text` | warn | A heading and adjacent text have little separation after accounting for leading |
| `tight-line-height` | warn | Rendered multiline text has line height below 1.2× the font size, or 1.1× for display type of 24px and up |
| `line-too-long` | info | Text lines exceed ~75 characters — hurts readability |

### Layout & Spacing

Checks spatial relationships between sibling elements, sections, and panels.

| Check | Severity | Description |
|---|---|---|
| `misaligned-siblings` | warn | Sibling elements have top or left edges 1–3px off from each other |
| `inconsistent-gap` | warn | Repeated same-tag children have uneven spacing between them |
| `inconsistent-section-spacing` | warn | Vertical gaps between adjacent sibling sections deviate > 50% from the local median |
| `inconsistent-padding` | warn | A component type has too many distinct padding values |
| `cramped-padding` | warn | Container elements with very tight padding (< 6px) around non-interactive content |

### Component Consistency

Flags visual sprawl across repeated component types.

| Check | Severity | Description |
|---|---|---|
| `too-many-sizes` | warn/error | A component type (button, input, etc.) has more size variants than expected |
| `too-many-weights` | warn | A component type uses too many distinct font weights |
| `inconsistent-rounding` | warn | Border radius values vary unexpectedly within a component type |
| `outlier` | warn/info | A single element deviates significantly from its peers in a style property |
| `component-inconsistency` | warn | Siblings with matching structure differ in size, spacing, typography or rounding. Text wrapping and variable list lengths alone do not trigger this check |
| `breadcrumb-inconsistency` | warn | Breadcrumb links or separators mix sizes, weights, glyphs, or spacing conventions |
| `border-radius-sprawl` | warn | Too many distinct border-radius values used across the page |
| `rounded-panel-overuse` | info | Rounded borders appear on most panel-like elements — may indicate overuse |

### Icons

Checks icon sizing and alignment within interactive elements.

| Check | Severity | Description |
|---|---|---|
| `inconsistent-icon-size` | warn | Icons (SVG/img) inside buttons, links, or flex containers vary in size by more than 2px |
| `misaligned-icon` | warn | Icon vertical center is offset from adjacent text center within the same parent |

### Overflow & Clipping

Detects content that is cut off or scrolling unexpectedly.

| Check | Severity | Description |
|---|---|---|
| `text-clipped` | warn | Element has `overflow: hidden` and content is wider/taller than the box — text is silently clipped |
| `text-truncated` | info | Element uses `text-overflow: ellipsis` — intentional but worth flagging |
| `nested-scroll` | warn | Two nested containers have actual scroll range on the same axis |

### Z-Index & Layering

Detects stacking context issues.

| Check | Severity | Description |
|---|---|---|
| `blocked-interactive` | error | A non-interactive overlay covers a control. UXly checks the center hit target in the viewport and uses geometry outside it |
| `excessive-z-index` | info | Non-interactive element uses `z-index` > 100 |

### Panels & Containers

Checks structural container relationships.

| Check | Severity | Description |
|---|---|---|
| `nested-panel` | warn | Panel-like elements (with borders or shadows) are nested inside each other |
| `adjacent-panels` | warn | Bordered/shadowed sibling panels have very small gaps (< 4px) between them |

## Output

UXly produces a JSON result with:

- **`score`** — 0–100 overall UI consistency score
- **`findings`** — array of `{ severity, category, message }` objects
- **`analyses`** — raw data from each analysis pass (consistency, contrast, palette, tap targets, etc.)

Use `--json` for the report on stdout or `--output <path>` to save it to a file.

`contrastMethod` reports how contrast was evaluated. The CLI normally
returns `masked-pixel-visible-viewport`; text outside the captured viewport uses
the DOM-composited fallback. Exact full-page pixel coverage would require tiled,
scrolling captures and special handling for fixed/sticky content.
Animated images, video, canvas, or other content that changes between captures
can introduce pixel noise. Offscreen contrast is an estimate. A background
painted by a sibling can differ from the ancestor colors UXly can compute.
Review uncertain cases in the viewport before changing a design.

## Demo regression suite

`test-patterns.html` contains 38 deliberately bad visual patterns, matching good
controls, and a separate palette/surface-token case. The contract for every case
is listed in `demo-expectations.js` and run independently so one global finding
cannot make an unrelated case pass.

```bash
npm run check
npm test
```

The demo runner starts a local server and an isolated headless Chromium session,
then injects the analyzer through CDP. Playwright-installed Chromium builds are
discovered automatically. The layered-opacity and foreground-gradient cases use
real masked pixel captures; all GOOD cases also fail if they produce any
non-informational finding other than the page-level token issues deliberately
present in the demo stylesheet. The CLI suite exercises help, usage errors,
JSON reports, failure thresholds, DOM-only analysis, and existing-browser connections.
Set `CHROME_PATH` if Chrome or Chromium is installed in a non-standard location.

The same runner exercises [offline calibration cases](scripts/calibration.mjs)
based on public homepages, [articles and documentation](scripts/reading-cases.mjs)
and [commerce pages](scripts/commerce-cases.mjs). Each case asserts the exact
error and warning categories. For example, a comparison table with a flush outer
column passes. Moving the missing gutter to an interior column must trigger a
warning. Other pairs cover captions, clipping, blocked controls and nested
scrolling. These tests require no network access to the reference sites.

## Live site review

Run the optional suite to inspect current public designs in a temporary
Chromium profile. List all page IDs or select a few by name.

```bash
npm run test:sites -- --list
npm run test:sites -- github-pricing govuk-passport apple-compare
npm run test:sites -- --narrow react-learn stripe-checkout
npm run test:sites
```

The default run visits every page at 1440 × 900. `--narrow` uses a 390 × 844
mobile viewport with the same browser user agent. The runner waits for fonts
and 1.8 seconds of settling time, then pauses active animations and videos.
Each run saves JSON reports and viewport captures under `.uxly/sites/`.

The command exits unsuccessfully if a page fails to load, appears empty, fails
its expected title check or cannot be analyzed. It continues through the other
pages. Localized titles may need review. Inspect captures for consent dialogs,
experiments or loading states before interpreting a change. Counts can vary,
and even well-designed pages can contain real issues. Use the offline cases
to verify a proposed rule change.

## License

MIT
