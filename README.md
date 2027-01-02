<img src="assets/images/header.png" width="100%" alt="UXly — UI Consistency Inspector" />

# UXly — UI Consistency Inspector

UXly renders pages in Chromium and checks readability, visual hierarchy, interaction cues, layout and consistency. It uses live DOM elements, computed styles, layout geometry and captured pixels.

## Agent and CLI usage

UXly requires Node.js 22 or newer and a Chromium-family browser. It automatically
finds Playwright-installed Chromium builds and common Chrome/Chromium locations.
Set `CHROME_PATH` or pass `--chrome` when the executable lives elsewhere.

```bash
./bin/uxly.mjs --help
./bin/uxly.mjs analyze http://localhost:5173 --json
./bin/uxly.mjs analyze http://localhost:5173 --output .uxly/report.json --fail-on error
```

Installing globally also makes the `uxly` binary available outside this directory.

```bash
npm install -g .
uxly analyze https://example.com --json
```

Use `--cdp` to inspect a tab in a Chromium instance with remote debugging enabled.

```bash
uxly analyze --cdp http://localhost:9222 --target localhost --json
```

Use `uxly analyze --help` for the complete, agent-readable contract. JSON is
written only to stdout. Operational errors go to stderr. The result includes
`schemaVersion`, `uxlyVersion`, the normal UXly analysis, capture method and
coverage, viewport, and elapsed time. Exit code `1` means a requested `--fail-on`
threshold was reached. Operational and usage failures return `2`.

### Inspect the page structure

```bash
uxly analyze http://localhost:5173/customers --structure --output .uxly/customers.json
```

`--structure` prints up to 120 components per viewport. Every JSON report
includes the full `pageModel`, even with `--no-screenshots`. For example,
a customer screen might contain this branch.

```text
[11] main-content (high)
  [12] panel “Customers” (high)
    [13] panel-header “Customers” (high)
      [14] heading “Customers” (title, high)
    [15] toolbar (actions, high)
      [16] label “Search” (labels [17], high)
      [17] search-input “Search” (search, controls [20], high)
      [18] button “Create” (primary-action, high)
    [20] table (data, high)
```

The model describes the visible interface. A sidebar can consist of a fixed
background, a scrolling menu and buttons on another layer. UXly groups them
by their position, shared edges and continuous color. A wide announcement
at the top of the screen stays a top bar even when marked up as an `aside`.
Aligned icon buttons can form a toolbar without a dedicated container.

On dashboards, repeated surfaces with a short caption above a larger number
can become cards with `purpose: "metric"`. UXly also recognizes compact
counters with a second, less prominent count. The caption names the card.
A search field, filters and actions can form one toolbar above a table,
including a two-line filter form on a narrow screen. A form used to edit a
single table cell can disappear from the visual hierarchy while the field
retains its name. Named forms and explicit references stay in the model.

With screenshots enabled, UXly scans the text-free viewport image for long
vertical boundaries and connected areas of similar color. A painted area
around a heading and controls can become a panel even when a pseudo-element
draws it. Aligned panels with similar dimensions and content can form a row
of cards. These are heuristics. Gradients, images, occlusion and low contrast
can obscure boundaries. Outside the capture and with `--no-screenshots`,
UXly uses measured boxes, computed styles and grouping cues.

For `cramped-padding`, UXly uses the same four captures as the contrast
check. It locates text lines in the browser, then measures visible letters
against the inner edges of the smallest enclosing surface in the image.
The text and surface can be on separate layers. A warning needs two tight
edges. A gap is tight below half the text size, with a minimum target of
8 CSS pixels. Compact badges, inline text backgrounds, monospace values
in tables and controls are excluded as panel candidates.

`analyses.crampedPadding` records the measured sides in `gaps` (CSS pixels)
with `source: "masked-pixel"`. Layout candidates whose text is outside the
capture remain in `analyses.unverifiedPadding` and do not reduce the score.
Without the four captures, UXly estimates spacing from layout and reports
`source: "layout"`. That estimate can miss separate layers and hidden text.

Browser semantics supply hints about control behavior, names and explicit
relationships. Existing groups provide a fallback for overflowing content.
A search box can control a table in another panel without moving into it.

The version 1 model is a flat index with two kinds of connections.

- `rootId` selects the page in `nodes`. Follow `parentId` and `childIds` for
  visual containment, ordered by top and left position. IDs are local to one
  capture and viewport. A region assembled from multiple layers or pixels
  can have a `visual-*` ID, an empty selector and no element-level `layout`.
- `relations` link `from` and `to` IDs. A label `labels` a control, a description
  `describes` it, a control `controls` its explicit ARIA targets, and a field
  with a `form` attribute `belongs-to` that form. Each edge cites its source.
  Only rendered endpoints appear in the graph.

Each node separates `type`, `visualType` and `purpose`. A section can look
like a panel. A button can be a primary action. `confidence` refers to
the inferred type. `evidence` lists the signals. The structure view and
cross-page comparison use the visible panel or card role for generic sections.
They also recognize a search field that opens a search dialog, navigation
that forms a masthead and a bottom notice that leaves the page visible.
Inert areas can contribute to the layout while their controls are inactive.
Purpose can be inferred,
for example from a filled button with a primary class or variant.

`rect` uses viewport CSS pixels. HTML nodes include computed `layout` information
and padding in top, right, bottom, left order. `extendsParent` marks bounds that
exceed the parent. `previousSibling` measures gaps and overlapping area against
the preceding modeled sibling. Overlap alone cannot establish click interception.
Names can include headings, button text and referenced labels, capped at 120
characters. The model skips field values and editable text. Treat reports
from signed-in pages as private.

UXly uses the model for panel detection, link and heading context, finding
ownership and four structural checks. Inspect `analyses.structure.patterns`
and `analyses.structure.issues` for the underlying IDs and measurements.
These checks are advisory. They leave the score and failure thresholds unchanged.

| Category | Signal |
|---|---|
| `toolbar-placement-outlier` | One panel places its toolbar on the opposite side of the content from at least three comparable siblings |
| `pagination-before-table` | The only detected pager for a table sits above it |
| `detached-table-search` | A search field sits wholly outside the panel containing its table |
| `competing-primary-actions` | Three or more primary buttons share an action row in a dialog |

The search and pagination checks require an unambiguous `aria-controls`
connection. UXly does not activate controls to guess what they do.

### Learn conventions across pages

Save reports for different pages of the same application at the same
viewport. Compare them offline without launching a browser.

```bash
for page in customers orders invoices deliveries; do
  uxly analyze "http://localhost:5173/$page" --output ".uxly/site/$page.json"
done
uxly compare .uxly/site/*.json --json
```

The comparison matches a unique header, footer, sidebar, panel, card, toolbar
or dialog in the same parent context. It compares component roles and their
rendered order while ignoring wording, capture IDs and repeated row counts.
A convention needs at least three distinct URLs and 75% agreement among
comparable pages. Repeated captures of a URL get one vote. Ambiguous regions
and conflicting repeats are excluded.

`patterns` gives the expected roles, support and sample size. A missing
secondary component or a toolbar moving across the content can produce an
informational `component-structure-drift` finding with the affected URL,
component ID and reference pages. The command accepts single-viewport reports
from one origin or local directory. Width, height and mobile mode must match.
There is no persistent training state.

### Compare viewport sizes

```bash
uxly analyze https://example.com --responsive --json --fail-on warn
```

`--responsive` checks 1440 × 900, 768 × 1024 and 390 × 844, with mobile
emulation at the narrowest size. Use `--viewport` separately for a single
custom size. The lowest-scoring viewport appears at the top level of the
report. Inspect `viewportReports` for results at each size. A finding at any
size can trigger `--fail-on`.

The comparison checks whether a matching form loses its submit control and
whether top navigation occupies at least half the viewport. A missing heading
or menu prompts review. A mobile layout may offer a different way to reach
the same content.

### Optional review command

```bash
uxly analyze https://example.com --review-command ./my-reviewer --json
```

Use a trusted executable to review each viewport with a model of your choice.
The command runs directly, without shell arguments. It requires screenshots
and works with `--responsive`. UXly runs no reviewer by default.

**Privacy** — The executable receives the visible page as a PNG, which can
include private text and filled fields. It may send this information to a
service. Check what it does before scanning a signed-in page. UXly excludes
form values from the structured element list.

The command reads one JSON object from standard input with `instruction`,
`viewport`, `screenshotBase64`, up to 120 visible controls and headings in
`elements`, and the first 40 `findings`. Write only JSON to standard output.
Each observation must cite at least one supplied element ID for this capture.

```json
{"observations":[{"message":"The cancel action dominates the checkout button.","evidence":["e1","e2"]}]}
```

Return `{"observations":[]}` when there is nothing to report. Limits are
90 seconds, 64 KiB of output, 20 observations and 1,000 characters per
message. Unknown IDs and invalid output fail the review. Observations are
advisory and have no effect on the score or finding thresholds.

## Feature Groups

UXly keeps a page-wide style inventory in `consistency`. Its findings compare
siblings and corresponding elements in repeated wrappers. A hero, pricing
card and footer can each have their own typography. Decorative mockups marked
`aria-hidden` or `inert` are excluded from style comparisons. The scanner still
checks overlays and focusable controls.

### Visual hierarchy and interaction

| Check | Severity | Description |
|---|---|---|
| `visual-clutter` | warn | Many competing images and text blocks occupy the viewport with little whitespace or column alignment |
| `weak-heading-hierarchy` | warn | At least three headings closely match the paragraphs beneath them in typography, alignment and spacing |
| `unnamed-image-control` | error | An image-only link or button lacks a detectable name |
| `button-without-semantics` | warn | Button-like text with a pointer cursor lacks keyboard focus and a control role |
| `conflicting-disabled-state` | warn | A dimmed, enabled action displays a not-allowed cursor |
| `misleading-link-cue` | warn | An underline appears on adjacent text while the actual link blends into the sentence |
| `indistinct-inline-link` | warn/info | A prose link relies on color alone. Contrast below 3∶1 against surrounding text triggers a warning |
| `inverted-action-hierarchy` | warn | A faint Next or Continue action appears beside a larger filled Cancel action |
| `crossed-labels` | warn | Two explicit labels each sit above or beside the other field in the same form group |
| `partial-hit-target` | warn | The center of a button works, but another control or a transparent layer intercepts at least 8 of 25 hit tests |
| `indistinguishable-choices` | warn | Two adjacent controls have different labels but look identical after truncation with an ellipsis |

These are visual heuristics. The action comparison recognizes English labels.
The clutter check estimates occupied space from text and image rectangles.
Inspect `analyses.visualHierarchy.metrics` and `analyses.interactionClarity.issues`
for the measurements and individual examples.

The label, hit area and truncated choice checks use the current viewport.
They send no clicks and do not read field values.
The label check requires a unique visual match in
both directions for two text fields, text areas or selects with one label
each. It skips groups with more than 128 fields.

The button check samples a 5 × 5 grid on up to 80 fully visible button boxes.
One blocker must win at least eight points with the button underneath.
The report includes the center, one intercepted point and the blocker.
These are browser hit tests. Event handlers can change what a click does.

For example, two file links can both read “Quarterly report…” even though
they open different files. UXly compares the full controls pixel for pixel,
including any icons, and checks for visible text using the existing captures.
It compares adjacent sibling links, buttons and tabs, skipping links to the
same destination. The check is unavailable with `--no-screenshots`.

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

UXly checks text contrast against WCAG AA thresholds and suggests palette
changes. Large text starts at 24 CSS pixels for regular type and about
18.67 CSS pixels for bold type (weight 700 or higher). The CLI
captures the visible viewport normally, without text, with black text,
and with white text. Normal/clean pixels provide the rendered foreground and
fully composited background. Black/white pixels provide a background-independent
glyph mask, so even foreground gradients that disappear into background gradients
are measured. This also covers opacity, images, filters, and stacked layers.

| Check | Severity | Description |
|---|---|---|
| `low-contrast` | error | Text fails WCAG AA contrast ratio (4.5:1 for normal text, 3:1 for large text). Suggests specific palette shades that pass |
| `missing-label` | error | A form field lacks a detectable name from a label, ARIA text or reference, title, or image submit alternative |
| `contrast-unverified` | info | Text changed between captures or its colors could not be established. Selectors are in `analyses.unverifiedContrast` |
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
| `cramped-padding` | warn | Visible text sits too close to at least two panel edges |
| `horizontal-overflow` | warn | Page content or controls extend beyond the available width |
| `mobile-scale` | warn | A narrow browser has shrunk the page below 80% scale |
| `tiny-ui-text` | warn | Visible control or label text is smaller than 11 CSS pixels |
| `overlapping-controls` | error | A sibling control covers most of another control and intercepts its center hit test |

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

The JSON result includes these fields.

- **`score`** — overall score from 0 to 100
- **`scoring`** — dimension scores, weights, deductions, weighted total and any score cap
- **`contrastCoverage`** — counts of pixel pairs, fallback estimates and unverified elements. Masked elements are a subset of pixel pairs.
- **`findings`** — array of `{ severity, category, message }` objects
- **`analyses`** — raw data from each analysis pass (consistency, contrast, palette, tap targets, etc.)
- **`pageModel`** — versioned component tree, geometry and explicit relationships
- **`visualUnits`** — nested view of the same components with up to 20 sample members per unit
- **`summary.componentCounts`** — counts by type across all levels, excluding the synthetic page root

Use `--json` for the report on stdout or `--output <path>` to save it to a file.

Scoring version 2 weights readability at 25%, hierarchy, interaction and
layout at 20% each, and consistency at 15%. Each dimension starts at 100.
Deductions increase logarithmically with the number of affected elements,
even when the report groups repeated examples. Informational findings carry
no penalty. Check `scoring.dimensions` for the count and points for each
category. If hit tests confirm that an overlay blocks a form’s only visible
submit control, the overall score is capped at 59. The score is a heuristic.
Review the evidence and coverage before relying on it.

`contrastMethod` reports how contrast was evaluated. The CLI normally
returns `masked-pixel-visible-viewport`. Text outside the captured viewport uses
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

### Visual model field test

The optional field test covers 140 public URLs in 14 groups. Each URL gets
two separate Chromium contexts at 1440 × 900 and 390 × 844. Both use the
same browser user agent. Start with a few sites or a group.

```bash
npm run test:model-sites -- --list
npm run test:model-sites -- docs svt openstreetmap
npm run test:model-sites
npm run test:model-sites -- --score "$capture_directory"
```

The separate framework suite covers 25 public examples and documentation
pages. It includes shadcn/ui dashboards, navigation, login and tasks, Tailwind,
Flowbite, daisyUI, Bootstrap, Tabler, Mantine, Radix, Material UI, Ant Design,
PrimeVue, Vuetify and Chakra UI. Run the entire suite or select examples by ID.

```bash
npm run test:model-sites -- --frameworks
npm run test:model-sites -- --frameworks shadcn-dashboard flowbite-users
```

Set `capture_directory` to the directory printed by the capture command. Scoring reads
saved files offline. The runner saves the actual viewport PNG used by the
analyzer, the JSON report and a summary of all attempts. It checks component
IDs, tree structure, bounds, counts, links and finding targets. Invalid models
and analysis failures fail the run. Unavailable pages and suspected blocks
are recorded separately. Check the images for challenges that returned HTTP 200.

Review the screenshots before opening the reports. Each line in `review.tsv`
has seven tab-separated fields, plus two before Notes in the framework suite.

| Field | What to record |
|---|---|
| Capture | Keep the generated filename stem. |
| State | Use `page`, `banner`, `overlay` or `login`. Use `gate` for blocks or wrong pages and `partial` for broken or incomplete views. |
| Sidebars | Count distinct visible side rails. Exclude gutters, advertisements and peer cards. |
| Search | Mark a visible search field, including field-shaped openers. Exclude lone icons. |
| Header | Mark a site-wide masthead or navigation strip. The scorer looks for a bar at least 55% wide starting within the upper 40% of the view. |
| Dialog | Mark a visible modal or blocking sheet. Exclude notices that leave the page usable. |
| Metrics (frameworks) | Count fully visible numeric summary cards. Exclude clipped cards and individual values inside a chart. |
| Table toolbar (frameworks) | Mark a row of filters or actions directly above a visible table. |
| Notes | Optionally describe an ambiguity. |

Use `1` for present and `0` for absent in the yes/no checks. Use `?`
for any unclear component, including one hidden by an overlay. Scoring skips
unclear labels, empty states, blocks and partial views. It reports exact
matches for positive examples separately from false positives. A site can
change its layout or consent flow between runs. Label each new capture.

### Challenge pages

The separate challenge suite includes the [W3C Before and After Demonstration](https://www.w3.org/WAI/demos/bad/),
[User Inyerface](https://userinyerface.com/), Arngren, Yale School of Art and
Berkshire Hathaway. It visits public pages without submitting forms. Use the
last two sites to check whether distinctive or sparse designs trigger noise.

```bash
npm run test:sites -- --challenge --list
npm run test:sites -- --challenge survey-before survey-after
npm run test:sites -- --challenge
```

After a complete desktop challenge run, pass its output directory to
`node scripts/benchmark.mjs <directory>`. The comparison checks 14 known
signals and 12 controls. It reports unresolved contrast separately.
These observations apply only to the selected patterns and page versions.

Compare specific findings across the W3C pairs. Look for unlabeled radio
buttons and a city selector on Survey, low-contrast cells on Tickets, and
tight line spacing on News. The W3C navigation above the examples can trigger
warnings on both versions. The runner prints element counts for labels and
contrast because the findings list groups repeated issues. Check the captured
image before treating a warning as a confirmed defect, especially around
moving text. A visual scan cannot establish whether a workflow is misleading.

### Comparing element frequencies

Run the reference and challenge suites at their default desktop size.
The optional follow-up suite contains six more pages, including GitHub
sign-in and the Wikipedia portal. Keep it separate when exploring a pattern.

```bash
npm run test:sites
npm run test:sites -- --challenge
npm run test:sites -- --followup
node scripts/patterns.mjs <reference-dir> <challenge-dir> [followup-dir] > .uxly/patterns.json
```

Use the directories printed by the three runs. The comparison gives each
page equal weight. For every HTML tag it reports how many pages contain it
and the median count per 100 content elements, including zeros. It also
compares the four W3C pairs and recalculates challenge medians without
Arngren so one extreme layout is easy to spot.

Each scan stores `analyses.frequencies.page` and `.viewport`. They count
rendered HTML boxes, including singleton roles, and skip hidden, inert and
ARIA-hidden content. The viewport includes intersecting boxes even if another
element covers them. Text blocks and large images per megapixel use the
visual hierarchy measurements. Repeated headings share a level and context
such as navigation or main content.

These counts do not affect scoring. Compare similar tasks at the same
viewport. A sign-in page might only need one heading. Four pages from a
single template give less independent evidence than four unrelated sites.

## License

MIT
