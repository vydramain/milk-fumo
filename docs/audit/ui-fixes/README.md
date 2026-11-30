# UI fixes audit

The [evidence index](evidence.json) lists 65 PNG captures from the app and both design stands, including three Default footer captures from baseline commit `c416a7e`. App entries record the theme, UI scale, DPR, viewport and canvas size. The [local launch instructions](../../../README.md#running) cover the app and both stands.

## Acceptance criteria

| Item | Result | Evidence |
|---|---|---|
| AC1 - Note scrolling | Met | The note and Desktop stand show `^ v` beside `Scroll`. The up and down arrows scroll the note in their respective directions. [Note scroll tests](../../../tests/note-scroll.test.mjs), [stand capture](win-55-design-system-note.png) |
| AC2 - Toggle state | Met | Active toggles stay visually pressed and expose `aria-pressed`. One-shot commands show a temporary press. [Toggle states and activation tests](../../../tests/ui-toggle-states.test.mjs), [off](win-55-desktop-1.5x-player-off.png) and [on](win-55-desktop-1.5x-player-on.png) captures |
| AC3 - Win-55 Desktop bars | Met | Theme sits directly to the left of Scale. The message row takes space only when needed and its text is readable. Default keeps Theme in the message row. `Shift+F2` works in both themes. [Desktop command bar tests](../../../tests/desktop-command-bar.test.mjs), [idle](win-55-desktop-1.5x-note.png) and [message](win-55-desktop-1.5x-message.png) captures |
| AC4 - Loading indicator and footer | Met | Physical pixel checks cover the Win-55 fill, text and continuous bottom border for `load`, `done` and `errr`. Both themes share the same outer top and bottom edges across the load indicator, address and Keyboard fields. The compact Default indicator matches the baseline for all three states at each of the three scales (nine comparisons). [Loading bar and footer tests](../../../tests/ui-loadbar.test.mjs), [Win-55 footer](win-55-footer-1.5x.png), [Default before](before-default-footer-1.5x.png) and [after](default-footer-1.5x.png) |
| AC5 - Win-55 catalog markers | Met | All eight file kind labels retain their text and distinguishable colors in ordinary and selected rows. [Catalog marker color tests](../../../tests/catalog-marker-colors.test.mjs), [parent selected](win-55-desktop-1.5x-catalog-parent-selected.png) and [audio selected](win-55-desktop-1.5x-catalog-audio-selected.png) captures |
| AC6 - Title buttons | Met | Both themes use rectangular, vertically aligned X and M frames with symmetric edge insets. Hit bounds follow the visible frames, including in Chromium at fractional DPR. [Title button tests](../../../tests/ui-title-buttons.test.mjs), [Desktop composition checks](../../../tests/ui-composition.test.mjs), [Default](default-desktop-1.5x-note.png) and [Win-55](win-55-desktop-1.5x-note.png) captures |
| AC7 - Separate Desktop tiles and Pocket tabs | Met | Desktop grouping controls and tutorial directions are gone. Manual Chromium checks exercised `Shift+W`, center and edge drops, and keyboard moves in both themes at all three scales. Only edge drops and keyboard moves rearrange tiles. Pocket tabs work in both orientations. [Desktop composition tests](../../../tests/ui-composition.test.mjs), [Pocket accessibility tests](../../../tests/ui-accessibility.test.mjs) |
| AC8 - Shared geometry and session state | Met in Chromium emulation | Shared theme parameters and hit geometry cover both themes, three Desktop scales at DPR 1.25, and both Pocket orientations at DPR 2.625. Theme changes retain open tiles, selection and playback. [Theme roles](../../../tests/ui-theme-roles.test.mjs), [capture matrix](../../../tests/ui-fixes-audit.test.mjs), [Desktop command bar](../../../tests/desktop-command-bar.test.mjs) and [playback and app session tests](../../../tests/playback-app-session.test.mjs) |
| AC9 - ASCII text | Met | Authored interface strings, stand labels and project documentation use ASCII forms for typographic punctuation. Font glyph data and the stand glyph specimen preserve their glyphs. User filenames and Markdown reach the renderer with their original characters. [Source and browser text tests](../../../tests/ui-ascii-text.test.mjs), [design notes](../../../DESIGN.md) |

## Definition of Done

| Item | Evidence |
|---|---|
| DoD1 - Criteria and regression tests | The table above records each criterion and its checks. The plan journal records subtask verification and review. The full local run of `node --test tests/*.test.mjs` passed 162 tests. |
| DoD2 - Visual coverage | The [65 captures](evidence.json) show the note hint, on and off toggles, lower bar and title buttons in both themes, the three load states and Win-55 catalog markers. The compact Default indicator matched the baseline for all nine combinations of state and scale. |
| DoD3 - User interactions | Browser tests exercised scrolling, toggles, title button hits, theme changes with session retention and Pocket tabs through the app. Manual Chromium checks covered Desktop movement and the absence of grouping in both themes at 1x, 1.5x and 2x at DPR 1.25. Pocket runs used touch emulation in portrait and landscape. |
| DoD4 - Documentation and ASCII | The [controls](../../../README.md#controls), [design notes](../../../DESIGN.md) and audit text were checked for ASCII punctuation and current commands. This documentation is the separate final change in the plan. |
| DoD5 - Repository handoff | The coordinating flow records phase reviews, one short subject per subtask commit, progress and the journal in the approved plan. The final flow report records integration and cleanup of temporary branches, worktrees and files. |

## Capture matrix and evidence

The app captures cover both themes at Desktop UI scales 1x, 1.5x and 2x, at a 1761x901 CSS viewport and DPR 1.25. The canvas buffer is 2201x1126 device pixels. Pocket captures cover portrait 393x852 and landscape 852x393, both at DPR 2.625; their canvas buffers are 1032x2237 and 2237x1032 device pixels respectively. The design stands provide examples of note scrolling, load bars, catalog markers, status bars and Pocket catalog controls.

Representative captures:

| Scene | Default | Win-55 |
|---|---|---|
| Desktop 1x note and footer | [PNG](default-desktop-1x-note.png) | [PNG](win-55-desktop-1x-note.png) |
| Desktop 1.5x message line | [PNG](default-desktop-1.5x-message.png) | [PNG](win-55-desktop-1.5x-message.png) |
| Desktop 2x note and footer | [PNG](default-desktop-2x-note.png) | [PNG](win-55-desktop-2x-note.png) |
| Pocket portrait tabs | [PNG](default-pocket-portrait-tabs.png) | [PNG](win-55-pocket-portrait-tabs.png) |
| Pocket landscape tabs | [PNG](default-pocket-landscape-tabs.png) | [PNG](win-55-pocket-landscape-tabs.png) |
| Design stand note | [PNG](default-design-system-note.png) | [PNG](win-55-design-system-note.png) |
| Design stand load bars | [PNG](default-design-system-loadbars.png) | [PNG](win-55-design-system-loadbars.png) |

The [full capture index](evidence.json) records the browser and dimensions for each capture. Chromium used touch and viewport emulation for Pocket. The results cover the listed Chromium geometry and interactions. Physical phones and other browser engines are outside this run.

## Reproduce

Run the capture test from the repository root with Node.js and Chromium available. The test writes 62 current PNGs and an `evidence.json` index.

```sh
UI_FIXES_OUTPUT=docs/audit/ui-fixes node --test tests/ui-fixes-audit.test.mjs
```

To add the three baseline PNGs and reproduce the compact Default comparison, extract the pre-fix files into a temporary directory and set `UI_FIXES_BASELINE`.

```sh
(
  set -eu
  baseline_dir=$(mktemp -d)
  trap 'rm -rf -- "$baseline_dir"' EXIT
  git archive c416a7e site example docs | tar -x -C "$baseline_dir"
  UI_FIXES_BASELINE="$baseline_dir" UI_FIXES_OUTPUT=docs/audit/ui-fixes node --test tests/ui-fixes-audit.test.mjs
)
```

The comparison serves the archived files and uses the current test script. It checks the compact Default indicator pixels for `load`, `done` and `errr` at 1x, 1.5x and 2x. This run writes all 65 PNGs and the full index.

## Implementation references

- Desktop layout, drop targets and Win-55 bars: [`site/js/workspace.js`](../../../site/js/workspace.js), [`site/js/layout.js`](../../../site/js/layout.js), [`site/js/theme.js`](../../../site/js/theme.js)
- Pocket tabs and note Scroll text: [`site/js/pocket.js`](../../../site/js/pocket.js), [`site/js/texts.js`](../../../site/js/texts.js)
- Browser audit: [`tests/ui-fixes-audit.test.mjs`](../../../tests/ui-fixes-audit.test.mjs)
- Local app and design stand instructions: [`README.md`](../../../README.md#running)
