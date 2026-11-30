# MILK-FUMO

A personal portfolio site shaped as a tiling window manager. The browser window is divided into tiles, as in i3: the tiles hold a file browser over the published content, notes, audio and video players, and web games. The content is a plain directory on the owner's server, served by nginx.

- The interface is drawn in one `<canvas>`. Transparent HTML controls provide names, roles and keyboard focus for the main actions. App iframes and Pocket video sit over their tiles. The site uses plain JavaScript modules in [`site/`](site/) and has no dependencies or build step.
- Everything can be done with the keyboard, with the mouse, or with both.
- The site is read-only for visitors; they write nothing to the published content.
- Chromium and Firefox are supported.
- A phone gets the pocket version: one tile on the screen, tabs at the bottom, Back closes the tile; it works upright and turned (see [DESIGN.md](DESIGN.md#pocket-version)).
- The address bar always shows the open file, as `/?open=music/ambient/track_01.mp3`; that address, copied and shared, opens exactly that file (see [DESIGN.md](DESIGN.md#links)).
- [`docs/design-system/`](docs/design-system/) shows every component the site draws and every motion, drawn by the site's own modules (see [DESIGN.md](DESIGN.md#design-system)); [`docs/pocket-design-system/`](docs/pocket-design-system/) does the same for the pocket version.

## Controls

The modifier key is **Shift**. Keys are matched by physical position (`KeyboardEvent.code`), so they work in any keyboard layout.

| To do | Mouse | Keyboard |
|---|---|---|
| Go to another tile | click it | `Shift` + arrows |
| Open or focus pmc | the **Open** cell of the bottom bar | `Shift+Enter` |
| Move a tile | drag its title bar to the edge of another | `Ctrl+Shift` + arrows |
| Resize | drag the border | `Shift+R`, then arrows; `Enter` or `Esc` to finish |
| Fullscreen and back | `M` in the title bar (a video also: its **Full** cell, or a double click on its frame) | `Shift+F` |
| Close a tile | `X` in the title bar | `Shift+Q`, also inside a game or app |
| Restart an app | the **Restart** cell of its key bar | `Shift+0`, also inside the app's frame |
| UI scale 1x, 1.5x or 2x | the **Scale** cell of the bottom bar | `Shift+S` |
| Switch theme | the **Theme** button immediately left of **Scale** in the bottom bar | `Shift+F2` |

The Desktop theme button is labeled **Theme: vgui2** in the default theme and **Theme: win-55** in Win-55. Tap the Pocket title-bar button labeled **Theme: vgui2** or **Theme: win-55** to switch themes; Pocket has no clock in its title bar.

In Pocket, the title bar shows the current file name (or `ppmc` for the catalog) and the theme button at the right. The first visit uses the **vgui2** theme. The browser remembers your choice in `localStorage`.

Why Shift, and what it costs: see [DESIGN.md](DESIGN.md#controls).

On Desktop, each tile has its own place in the split layout. Drag a title bar to an edge of another tile to move it there; dropping in the center does nothing. Pocket keeps its bottom tabs for switching between open tiles. Rotating the phone rearranges the current Pocket layout without reloading the page; open tiles, app state, the selected media file and playback position are retained.

## Running

Three things run from this repository: the design system, the dev build and the prod build. There is no build step: a "build" is an nginx container that serves [`site/`](site/) and a content directory. All commands run in the repository root.

| What | Needs |
|---|---|
| Local app at `http://127.0.0.1:10010/` | Docker with the Compose plugin |
| Desktop and Pocket design stands on port 8000 | Python 3 or another static HTTP server |
| Production app | Docker with the Compose plugin |

### Run the app locally

```sh
docker compose --env-file .env.dev up
```

Open <http://localhost:10010>. [`.env.dev`](.env.dev) publishes port 10010 on `127.0.0.1` and mounts the example content in [`example/`](example/). All files in the example are test files.

**Content.** A variable set in the shell takes precedence over the env file, so other content is served with, for example:

```sh
CONTENT_DIR=./docs/design-system/content docker compose --env-file .env.dev up
```

**Editing.** `site/` and the content are mounted, so a changed file is served on the next reload of the page, without a restart. A change to [`nginx/nginx.conf`](nginx/nginx.conf) needs `docker compose --env-file .env.dev restart`.

**Stopping.** `Ctrl+C`, then `docker compose --env-file .env.dev down`. Every compose command needs the env file, because [`compose.yml`](compose.yml) requires `HOST_PORT` and `CONTENT_DIR`.

### Open the design stands

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

- Desktop stand at <http://127.0.0.1:8000/docs/design-system/>
- Pocket stand at <http://127.0.0.1:8000/docs/pocket-design-system/>

The Python server serves the repository root so the stands can load `site/js/`. Opening <http://127.0.0.1:8000/> shows the repository directory listing. Both stands use the fixtures in [`docs/design-system/content/`](docs/design-system/content/). Set the scale and network in the stand controls or with `?ui=2&net=slow`. The network settings are `fast`, `slow`, `stalled` and `offline`. Add `theme=win-55` to the query string to open Win-55. `Ctrl+C` stops the server.

### Prod build

On the server:

1. Clone the repository.
2. Copy [`.env.prod.example`](.env.prod.example) to `.env.prod` and set `CONTENT_DIR` to the absolute path of the content directory, the one the owner uploads to over SFTP, and `HOST_PORT` to a free port.
3. Put `readme.md` in the root of the content directory, and check that nginx can read every file. A file that only its owner can read (mode 600) is served as 403, and its picture or track does not play. This lists such files:

   ```sh
   find <content> -type f ! -perm -o=r
   ```

4. Start it:

   ```sh
   docker compose --env-file .env.prod up -d
   ```

5. The port is published on `127.0.0.1` only. TLS and the public address are set up on the host: a reverse proxy that forwards to `127.0.0.1:<HOST_PORT>`. The proxy must not cap the response size (Godot games are cut at about 5 MB by such a cap).

**Updating.** New content needs nothing: it is served once it is uploaded. New site code is `git pull`, served on the next page load. A change to `nginx/nginx.conf` needs `docker compose --env-file .env.prod restart`.

**Error pages.** nginx answers 400, 403, 404, 405, 414, 500 and 503 with [`site/error.html`](site/error.html), keeping the status code; the page draws the site's own error screen. 502 and 504 come from the host's reverse proxy, which keeps its own pages.

**Operating.** `docker compose --env-file .env.prod logs -f` shows the requests; `docker compose --env-file .env.prod down` stops the site. The service is `restart: unless-stopped`, so it comes back after a reboot when Docker starts on boot.

**Without Docker.** Any nginx with [`nginx/nginx.conf`](nginx/nginx.conf) works as well; its `root /srv/site` and `alias /srv/content/` are then set to the real paths.

## License

The code is MIT, see [LICENSE](LICENSE).

The `VGA_9X16` table (PxPlus IBM VGA 9x16) and the Cyrillic block of the `RV_FONT` table (rv_font) in [`site/js/font_data.js`](site/js/font_data.js) are CC BY-SA 4.0. The full license text of PxPlus IBM VGA is [third_party/pxplus-ibm-vga/LICENSE](third_party/pxplus-ibm-vga/LICENSE); the origin of both fonts is in [third_party/pxplus-ibm-vga/ORIGIN.md](third_party/pxplus-ibm-vga/ORIGIN.md) and [third_party/rv_font/ORIGIN.md](third_party/rv_font/ORIGIN.md).

The Win-55 theme adapts the palette and control styling from win-55-ui. [Win-55 UI attribution and license](third_party/win-55-ui/win-55-ui.md)

The bundled Win-55 font ships with its [source and conversion notes](third_party/win-55-font/ORIGIN.md), [font license and exceptions](third_party/win-55-font/License.txt) and [GPL v2 text](third_party/win-55-font/GPL-2.0.txt).

The project document, covering the purpose, the structure and the reasons behind the decisions, is [DESIGN.md](DESIGN.md).

## What is on the screen

The screen is divided into tiles of six types: pmc, note, player, video, app and image. Each of pmc, note, player, video and image has one tile; an app has one tile per app. Every tile ends with a key bar whose cells can be clicked.

pmc is the file manager: two panels in one tile, in the spirit of early Midnight Commander. Details of the tiles and of pmc are in [DESIGN.md](DESIGN.md).

## UI refactor verification

The UI refactor records 142 matching before/after captures, 34 supplementary captures and 116 passing local tests. See the [completion report](docs/audit/ui-refactor-report.md) for the acceptance criteria and remaining coverage gaps, or the [visual comparison](docs/audit/ui-refactor-after/README.md) for screenshots and frame timings.

The later [UI fixes audit](docs/audit/ui-fixes/README.md) records the Desktop and Pocket fixes, 65 captures and its Chromium emulation limits.
