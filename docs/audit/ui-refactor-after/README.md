# UI refactor comparison

The [before](../ui-refactor-before/evidence.json) and [after](evidence.json) indexes each describe 142 matching PNGs by filename stem. Each record gives the theme, mode, UI scale, device pixel ratio (DPR), CSS viewport, and Canvas buffer. App records also give geometry and media, playback, Full, history, and URL state where applicable. Transition filenames use the starting theme.

Run from the repository root with Node.js 22 and Chromium on PATH. Set `CHROMIUM` to use a different executable. The capture uses the S1 fixtures and the same catalog date, viewport profiles, crops, and measurement code. Both captures ran in headless Chromium 156.0.8078.79 on Arch Linux x86_64, with Node.js 22.18.0 and an AMD Ryzen 7 5800X.

```sh
UI_AUDIT_OUTPUT=docs/audit/ui-refactor-after node --test tests/ui-baseline.test.mjs
UI_SUPPLEMENT_OUTPUT=docs/audit/ui-refactor-supplement node --test tests/ui-supplement.test.mjs
node --test tests/*.test.mjs
```

## Scene coverage

- Desktop app in both themes at 1x, 1.5x, and 2x, at 1121x721 CSS px and DPR 2. The capture includes startup tiles, a maximized tile, a video tile, and native video Full.
- Pocket app in both themes at the five profiles below. The video and iframe start in portrait, enter native Full, rotate to landscape in Full, and exit to the landscape tile. At 393x852 CSS px and DPR 3, additional scenes cover media theme changes, CSS Full for the iframe and its Back and Forward transitions, and catalog Back from `/music/ambient/` to `/music/`.
- Desktop stand in both themes at UI 1.5x, 1121x721 CSS px and DPR 2. Images show environment, footbars, tiles, maximized, and video Full in order. Pocket stand images show the catalog, video, and iframe stages at stage UI 4x in the same browser viewport and DPR. The [stand parity tests](../../../tests/design-system-parity.test.mjs) additionally check the Desktop catalog's selected-folder read failure and Pocket's catalog Back and Full video and iframe scenes in both themes.

| Pocket UI scale | Portrait CSS viewport | Landscape CSS viewport | DPR |
| --- | --- | --- | --- |
| 1x | 240x320 | 320x240 | 1 |
| 2x | 375x667 | 667x375 | 1.5 |
| 3x | 375x667 | 667x375 | 2 |
| 4x | 393x852 | 852x393 | 2.625 |
| 5x | 430x932 | 932x430 | 3 |

The [supplementary index](../ui-refactor-supplement/evidence.json) covers 34 more captures across both themes.

- Desktop startup tiles at all three UI scales, at 1921x1081 CSS px and DPR 1 and at 1537x865 CSS px and DPR 1.25.
- Pocket catalog at UI 1x and DPR 1, opened in a nested folder at 240x320 CSS px, then rotated to 320x240. Back opens the parent and reselects the folder it left.
- Pocket video and iframe at 393x852 CSS px and DPR 3, entering and returning from native Full in portrait. The video also enters and returns from CSS Full in portrait. These checks assert the same media element and restored tile bounds after each exit.
- Populated root catalogs on both stands after fonts and listings settle. The stands share the fixture and browser viewport and use their own stage UI scales.

Pocket uses Chromium touch and viewport emulation. The layout rule allows scales above 5x as the shorter device-pixel edge grows. These captures leave higher scales, viewport and DPR combinations outside the listed profiles, and native gestures on physical devices unmeasured.

## Five Desktop detail crops

All crops use the startup scene at UI 1.5x and DPR 2. They reproduce the five areas described in the plan.

| Area | Default before | Default after | Win-55 before | Win-55 after |
| --- | --- | --- | --- | --- |
| Catalog with `done` and date | [PNG](../ui-refactor-before/default-detail-catalog-done-date.png) | [PNG](default-detail-catalog-done-date.png) | [PNG](../ui-refactor-before/win-55-detail-catalog-done-date.png) | [PNG](win-55-detail-catalog-done-date.png) |
| `done` next to `Keyboard` | [PNG](../ui-refactor-before/default-detail-done-keyboard.png) | [PNG](default-detail-done-keyboard.png) | [PNG](../ui-refactor-before/win-55-detail-done-keyboard.png) | [PNG](win-55-detail-done-keyboard.png) |
| Left title edge with `X` | [PNG](../ui-refactor-before/default-detail-title-left-x.png) | [PNG](default-detail-title-left-x.png) | [PNG](../ui-refactor-before/win-55-detail-title-left-x.png) | [PNG](win-55-detail-title-left-x.png) |
| Right title edge with `M` | [PNG](../ui-refactor-before/default-detail-title-right-m.png) | [PNG](default-detail-title-right-m.png) | [PNG](../ui-refactor-before/win-55-detail-title-right-m.png) | [PNG](win-55-detail-title-right-m.png) |
| Tile, theme button, and bottom bar | [PNG](../ui-refactor-before/default-detail-tile-theme-bottom-bar.png) | [PNG](default-detail-tile-theme-bottom-bar.png) | [PNG](../ui-refactor-before/win-55-detail-tile-theme-bottom-bar.png) | [PNG](win-55-detail-tile-theme-bottom-bar.png) |

## Geometry and session

Every app capture has an opaque last Canvas pixel. Desktop video Full at UI 1.5x uses a 2242x1442 device-pixel buffer and places the video at `[0, 90, 2242, 1262]` (x, y, width, height) in both themes. Pocket Full overlays match the Canvas bounds before and after rotation at all five profiles.

Pocket theme changes preserve the same video, paused position (1 s), source, and URL. The iframe keeps its identity through theme change, CSS Full, Back, and Forward. Back restores the previous iframe bounds. Forward restores the history marker with normal tile geometry. Separate [geometry](../../../tests/render-geometry.test.mjs) and [session](../../../tests/playback-app-session.test.mjs) tests check clipped input, shared bounds, Full, and live media behavior.

## Frame timings and operations

Each result covers 20 Desktop JavaScript render callbacks at UI 1.5x, 1121x721 CSS px and DPR 2. The static scene dispatches identical-size resize events. The video scene plays the local teaser muted from the start. The median uses the upper middle sample, as recorded by the harness. Operations are totals.

| Theme | Scene | Median ms before -> after | Total ms before -> after | Canvas size writes | Transform calls | Pattern creations |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Default | Static | 2.3 -> 2.1 | 47.5 -> 41.8 | 40 -> 0 | 20 -> 0 | 60 -> 0 |
| Default | Video | 3.9 -> 3.0 | 80.1 -> 60.6 | 40 -> 0 | 20 -> 0 | 60 -> 0 |
| Win-55 | Static | 2.6 -> 3.9 | 54.1 -> 79.3 | 40 -> 0 | 20 -> 0 | 0 -> 0 |
| Win-55 | Video | 5.0 -> 4.4 | 101.4 -> 88.5 | 40 -> 0 | 20 -> 0 | 0 -> 0 |

All four after scenes recorded zero repeated operations. The Win-55 static scene took longer in this capture. One run per tree measures the combined refactor and leaves run-to-run variance and the contributions of individual changes unmeasured.
