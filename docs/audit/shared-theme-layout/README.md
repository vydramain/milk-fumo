# Shared theme layout audit

The screen owns control composition: its controls, order, rows and regions are shared by Default and Win-55. The active theme supplies fonts, dimensions, spacing and drawing style. The Desktop session audit switches themes with `Shift+F2` while a note, catalog selection, playing video and running app are live.

## Acceptance criteria

| Criterion | Result | Evidence |
|---|---|---|
| AC1 - Same layout (R1) | Met | The `Theme` control is immediately left of `Scale` in the Desktop bottom row in both themes. [Desktop command bar](../../../tests/desktop-command-bar.test.mjs), [shared screen composition](../../../tests/shared-screen-composition.test.mjs), [Default command row](default-desktop-command-bar.png), [Win-55 command row](win-55-desktop-command-bar.png) |
| AC2 - Screen owns composition (R2) | Met | Screen code owns the controls and their order; theme roles provide styling. Composition checks cover the catalog View control, Pocket launcher and Pocket player fit. [UI composition](../../../tests/ui-composition.test.mjs), [theme roles](../../../tests/ui-theme-roles.test.mjs), [shared screen composition](../../../tests/shared-screen-composition.test.mjs) |
| AC3 - Theme dimensions and hit areas (R3) | Met in the audited Chromium emulation | Geometry and interaction checks compare painted controls with their hit areas at the selected theme's dimensions. [UI composition](../../../tests/ui-composition.test.mjs), [Desktop command bar](../../../tests/desktop-command-bar.test.mjs) |
| AC4 - Theme is a command (R4) | Met | Theme uses the shared command row and its command press treatment. Click and `Shift+F2` switch themes. [Desktop command bar](../../../tests/desktop-command-bar.test.mjs), [shared theme session](../../../tests/shared-theme-layout.test.mjs), [Default command row](default-desktop-command-bar.png), [Win-55 command row](win-55-desktop-command-bar.png) |
| AC5 - Preserve the session (R5) | Met in Chromium emulation | The audit preserves open tiles, selected files, focus, note scroll, playback state and position, and the same running iframe and document across switches. [Shared theme session](../../../tests/shared-theme-layout.test.mjs), [playback and app session](../../../tests/playback-app-session.test.mjs) |
| AC6 - Three catalog fields (R6) | Met | The catalog status, full-row load indicator and date are adjacent, each with its own frame. Checks cover `load`, `done` and `errr` in both themes. [Load bar checks](../../../tests/ui-loadbar.test.mjs), [UI composition](../../../tests/ui-composition.test.mjs), [Default load](default-catalog-load.png), [Default done](default-catalog-done.png), [Default errr](default-catalog-errr.png), [Win-55 load](win-55-catalog-load.png), [Win-55 done](win-55-catalog-done.png), [Win-55 errr](win-55-catalog-errr.png) |

## DoD

- **DoD1 - Shared layout, theme styling:** reviewed against the screen composition and theme-role checks in [UI composition](../../../tests/ui-composition.test.mjs), [shared screen composition](../../../tests/shared-screen-composition.test.mjs) and [theme roles](../../../tests/ui-theme-roles.test.mjs).
- **DoD2 - Desktop bottom row:** captured in both themes above; command tests cover click, keyboard activation and hit geometry.
- **DoD3 - Session retention:** verified through the standard app entry in the [shared theme session test](../../../tests/shared-theme-layout.test.mjs), including the same iframe instance.
- **DoD4 - Catalog row:** six captures above show both themes and all three indicator states.
- **DoD5 - Verification and report:** the complete local suite passed with 181 tests using concurrency 2. The first run at default concurrency had one isolated failure without a retained diagnostic; the repeated run with concurrency 2 passed. Local app at port 8080 was also checked in a real browser, including switching Theme. The local plan journal at `.codex/plans/2026-11-30-shared-theme-layout.md` records the S1-S3 red checks, each subtask review and commit, and cleanup.

Reproduce the capture-producing session check from the repository root:

```sh
SHARED_THEME_OUTPUT=docs/audit/shared-theme-layout node --test --test-concurrency=2 tests/shared-theme-layout.test.mjs
```

Run the complete suite:

```sh
node --test --test-concurrency=2 tests/*.test.mjs
```

The work used Chromium emulation. A previously observed, very short Desktop quick-view overlap at 694x122 remains a small-viewport limit and is not represented as covered by these captures.
