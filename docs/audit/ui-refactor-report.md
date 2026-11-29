# UI refactor completion report

The execution plan and journal are in the local file `.codex/plans/2026-11-27-milk-fumo-ui-refactor.md`. The audit includes [before captures](ui-refactor-before/README.md), [matching after captures](ui-refactor-after/README.md) and [supplementary captures](ui-refactor-supplement/evidence.json).

## Acceptance criteria

| Criterion | Status | Evidence and limits |
|---|---|---|
| AC1 — Visual consistency across display modes | **Partial** | Both themes have paired views for Desktop 1×/1.5×/2×, five Pocket profiles at 1×–5× in portrait and landscape, and applicable Full scenes. The five details have paired crops and targeted [composition tests](../../tests/ui-composition.test.mjs). Higher Pocket scales, other viewport/DPR combinations and alignment in every applicable scene remain unverified. See the [scene inventory](ui-refactor-after/README.md#scene-coverage). |
| AC2 — Theme hierarchy | **Met** | In Win-55, focus follows the Desktop pointer, selected-tab styling follows touch in Pocket, and fields, controls and secondary status have distinct treatments. Default's hint foreground and background match the original colors. See the [theme tests](../../tests/ui-theme-roles.test.mjs). |
| AC3 — Physical edges and clipped input | **Met** | Tests check shared device-pixel boundaries at integer and fractional DPRs, clipped and fully hidden controls, and one tap target at a tab seam in either registration order. The browser captures measure video and iframe bounds before, during and after Full and rotation for the listed profiles. See the [geometry tests](../../tests/render-geometry.test.mjs), [tab seam tests](../../tests/pocket-player.test.mjs) and [geometry results](ui-refactor-after/README.md#geometry-and-session). |
| AC4 — Text metrics and rasterization | **Partial** | The [font metrics tests](../../tests/ui-font-metrics.test.mjs) compare pending, loaded and rejected font states across the Desktop scales and five Pocket profiles. The [Chromium pixel test](../../tests/ui-text-raster.test.mjs) confirms that Desktop 1.5× glyphs add no intermediate edge colors in either theme. Metrics above Pocket 5× remain unverified. |
| AC5 — Session and Pocket navigation | **Partial** | Live video, its position and the same iframe survive theme changes. The app tests cover Back to the parent folder, browser and CSS Full, Back and Forward, and representative keyboard and touch interactions. Native system gestures on physical devices remain unverified. See the [geometry and session results](ui-refactor-after/README.md#geometry-and-session) and [supplementary tests](../../tests/ui-supplement.test.mjs). |
| AC6 — Accessible controls | **Met** | The [Chromium accessibility tests](../../tests/ui-accessibility.test.mjs) check names, roles, selected tabs and activation. They also exercise mouse, keyboard and touch-emulated input and focus transfer to an iframe. |
| AC7 — Shared rules and component boundaries | **Met** | [DESIGN.md](../../DESIGN.md#shared-geometry-rendering-and-input) records layout, theme and state ownership. [Catalog](../../tests/catalog-state.test.mjs), [viewer](../../tests/viewer-state.test.mjs) and [session](../../tests/playback-app-session.test.mjs) tests exercise the logic without Canvas. |
| AC8 — Repeatable frame construction | **Met** | [Transition tests](../../tests/render-transitions.test.mjs) check repeated frames, catalog state and URL updates on navigation. They also assert that video and iframe bounds are applied after frame construction. |
| AC9 — Measured render resource reuse | **Met** | The [benchmark](ui-refactor-after/README.md#frame-timings-and-operations) compares 20 render callbacks per scene. Repeated Canvas size writes, transforms and pattern creations fell to zero. The static Win-55 median rose from 2.6 ms to 3.9 ms. Geometry and input tests passed. |
| AC10 — App and design-system verification | **Met** | Both stands use application components. The scene indexes give the theme, mode, UI scale, DPR, viewport and state. The [stand parity tests](../../tests/design-system-parity.test.mjs) exercise both themes, and the [app captures](ui-refactor-after/README.md#geometry-and-session) cover theme changes, Back, Full and DOM-overlay geometry. |

## Definition of Done

| Item | Status | Evidence and limits |
|---|---|---|
| DoD1 — Criteria and local tests reported | **Partial** | The report links evidence for AC1–AC10. All 116 local tests passed. AC1, AC4 and AC5 have coverage gaps described above. |
| DoD2 — Comparable visual evidence | **Partial** | There are 142 matching pairs, including [crops of all five areas in both themes](ui-refactor-after/README.md#five-desktop-detail-crops), plus 34 supplementary captures. The indexes record scene settings. Pocket scales above 5× remain uncaptured. |
| DoD3 — Geometry and text measured | **Met** | Geometry, clipping, tab seams and font metrics passed the tests linked under AC3 and AC4. Pixel readback confirms solid 1.5× glyph edges in both themes. |
| DoD4 — User scenarios through the app | **Met in Chromium** | The [browser scenarios](../../tests/ui-baseline.test.mjs) and [accessibility tests](../../tests/ui-accessibility.test.mjs) exercised the app's entry point, theme changes, rotation, Back and Forward, Full, session identity and accessible actions with mouse, keyboard and emulated touch. |
| DoD5 — Architecture reviewed | **Met** | S1–S13 passed review. The [architecture notes](../../DESIGN.md#shared-geometry-rendering-and-input) identify the rule owners, component boundaries and overlay placement. The [transition tests](../../tests/render-transitions.test.mjs) cover repeatable frame construction and side effects. |
| DoD6 — Optimization measured | **Met** | The [frame measurements](ui-refactor-after/README.md#frame-timings-and-operations) record timing and operations for static and video scenes in the same environment. Geometry and input passed after the changes. One run per tree leaves run-to-run variance unmeasured. |
| DoD7 — Repository handoff | **Met** | The [launch instructions](../../README.md#running) were verified locally. This report and the plan journal record the work. The documentation commit is last, with one short subject per subtask. The local journal records the final hash and cleanup after integration. |

## Launch checks

The documented Python HTTP server served both design-system pages. Both rendered in Chromium, and the four stand parity tests passed. The dev Compose service ran locally through a rootless Podman socket with the cgroupfs manager. The nginx configuration check passed, and the app root and example content returned HTTP 200. The [comparison report](ui-refactor-after/README.md) records the audit commands and browser environment.

## Commits

| Step | Commit |
|---|---|
| S1 | `c600be7` — `test: capture refactor baselines` |
| S2 | `8c2f262` — `ui: align hit regions with clipping` |
| S3 | `de05176` — `ui: unify layout metrics` |
| S4 | `362a088` — `ui: stabilize font metrics` |
| S5 | `d061fc6` — `ui: rasterize 1.5x text without smoothing` |
| S6 | `4b804e4` — `ui: define theme roles and hierarchy` |
| S7 | `80a43d3` — `catalog: share directory state across views` |
| S8 | `dae276e` — `viewer: separate note and image state from drawing` |
| S9 | `5874d01` — `media: separate playback and app state from views` |
| S10 | `d83682a` — `render: move state transitions out of drawing` |
| S11 | `ca5c648` — `ui: expose accessible controls` |
| S12 | `ae5a498` — `render: reuse canvas resources across frames` |
| S13 | `7c34ee1` — `test: verify refactored ui across display modes` |
| S14 | `docs: record ui refactor and verification` |
