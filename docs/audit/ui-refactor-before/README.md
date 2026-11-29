# UI refactor baseline

Source tree `7950efa415b50f7a5f6e4288f6d0e5ff03477d08`. The capture test served the app entry point with checked-in `example/` content and a fixed catalog date of 2020-01-01. The design-system pages used their own fixtures. The original screenshot files listed in the plan were unavailable in this environment. The crops below reproduce the five described areas in the app.

## Reproduce

Run from the repository root with Node.js 22 and Chromium on PATH. Set `CHROMIUM` to use a different executable.

```sh
UI_AUDIT_OUTPUT=docs/audit/ui-refactor-before node --test tests/ui-baseline.test.mjs
node --test tests/render-geometry.test.mjs tests/render-desktop-full.test.mjs
```

The capture ran in headless Chromium 156.0.8078.79 on Arch Linux x86_64, with Node.js 22.18.0 and an AMD Ryzen 7 5800X. Pocket uses Chromium touch and viewport emulation. [evidence.json](evidence.json) indexes all 142 PNGs by filename stem and gives the rendered theme, mode, UI scale, DPR, CSS viewport, and Canvas buffer for each. App records also include the Canvas and available media bounds, playback state, native and CSS Full state, the Pocket Full history marker, and URL. Transition filenames use the starting theme.

## Scene inventory

- Desktop app, both themes, UI 1x, 1.5x and 2x, 1121x721 CSS px at DPR 2. Startup tiles, a maximized tile, the video tile and native video Full at each scale. Ten detail crops from the 1.5x startup scene are linked below.
- Pocket app, both themes, video and game iframe at each profile below. Starts in portrait, enters native Full, rotates to landscape while Full, then exits to the landscape tile. At 393x852 CSS px and DPR 3 it also records theme switching for both media types, game CSS Full with Back and Forward, and catalog Back from `/music/ambient/` to `/music/`.
- Desktop design system, both themes at UI 1.5x, 1121x721 CSS px, DPR 2. Numbered captures show environment, footbars, tiles, maximized, and video Full in order. Pocket design system, both themes at stage UI 4x and the same viewport and DPR. Numbered captures show the catalog, video, and game stages in order.

| Pocket UI scale | Portrait CSS viewport | Landscape CSS viewport | DPR |
| --- | --- | --- | --- |
| 1x | 240x320 | 320x240 | 1 |
| 2x | 375x667 | 667x375 | 1.5 |
| 3x | 375x667 | 667x375 | 2 |
| 4x | 393x852 | 852x393 | 2.625 |
| 5x | 430x932 | 932x430 | 3 |

| Area | Default | Win-55 |
| --- | --- | --- |
| Catalog with `done` and date | [PNG](default-detail-catalog-done-date.png) | [PNG](win-55-detail-catalog-done-date.png) |
| `done` next to `Keyboard` | [PNG](default-detail-done-keyboard.png) | [PNG](win-55-detail-done-keyboard.png) |
| Left title edge with `X` | [PNG](default-detail-title-left-x.png) | [PNG](win-55-detail-title-left-x.png) |
| Right title edge with `M` | [PNG](default-detail-title-right-m.png) | [PNG](win-55-detail-title-right-m.png) |
| Tile, theme button, and bottom bar | [PNG](default-detail-tile-theme-bottom-bar.png) | [PNG](win-55-detail-tile-theme-bottom-bar.png) |

## Geometry and transitions

Every app capture had an opaque bottom-right Canvas pixel. Desktop Full at UI 1.5x used a 2242x1442 device-pixel buffer and drew the video at `[0, 90, 2242, 1262]` (x, y, width, height). In Pocket Full, the DOM video and iframe bounds matched the Canvas at every recorded profile before and after rotation. At DPR 2.625 the portrait and landscape buffers were 1032x2237 and 2237x1032 device pixels.

Pocket theme switching retained the same video element, URL, and paused position at 1 s. The game kept the same iframe through theme switching and history traversal. With native Full denied, CSS Full filled the Canvas and set the Full history marker. Back restored the previous tile bounds and cleared the marker. Forward restored the marker with the tile still at its normal bounds and CSS Full inactive.

## Frame timings and operations

Each row covers 20 Canvas render callbacks at Desktop UI 1.5x, 1121x721 CSS px, DPR 2. The static scene requests identical-size redraws using resize events. The video tile screenshot and its playback fields describe the scene before benchmarking. The benchmark then plays the local teaser muted from the start. Timings measure time inside the JavaScript callback. The median column uses the upper middle sample, as recorded by the capture test. Operations are totals over the 20 callbacks.

| Theme | Scene | Median (ms) | Total (ms) | Canvas size writes | Transform calls | Pattern creations |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Default | Static | 2.3 | 47.5 | 40 | 20 | 60 |
| Default | Video | 3.9 | 80.1 | 40 | 20 | 60 |
| Win-55 | Static | 2.6 | 54.1 | 40 | 20 | 0 |
| Win-55 | Video | 5.0 | 101.4 | 40 | 20 | 0 |
