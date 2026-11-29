// The pocket version: the site on a touch-first device (DESIGN.md, Pocket version). One tile fills the screen, as one
// program on a Pocket PC; the open tiles are slanted tabs at the bottom; Back closes the current tile.
// Pocket shares the tile bodies and adds its title bar, touch controls, message line and tab strip.
import { C, style, theme, catalogMarkerInk } from './theme.js';
import { RV, VGA, uiFont, textWidth, fitText, wrapText } from './font.js';
import {
  Hits, box, button, drawPressedHit, wellFrame, keyBar, NO_KEYS, statusContents, titleBackdrop, titleLabel, tileTab, tabWidth,
} from './widgets.js';
import { CONTROL_GAP, CONTROL_H, CONTROL_ROW, FIELD_TEXT_INSET, MSG_H, TILE_BORDER, TITLE_LABEL_PAD } from './metrics.js';
import { centeredY, contentRect, equalCellGap, rowCell, splitRight, tabsRect, titleRect } from './layout.js';
import { FolderState, KIND, kindOf, setOf, formatSize, isApp, resolveLink } from './catalog.js';
import { NoteBody } from './note.js';
import { Player } from './media.js';
import { ImageView } from './image.js';
import { AppPane } from './app.js';
import { HOME_NOTE, START_DIR } from './config.js';
import { POCKET_ACTIONS, PLAYER_KEYS, P, T, ERRORS, LINK_LINES } from './texts.js';
import { placeOverlay, replaceAddress } from './view.js';

export const POCKET_W = 240;   // the layout width of a Pocket PC screen; the scale is the largest whole one that fits
export const ROW = RV.lines.pocketListRow.height; // Default list row sized for touch
export const BAR = CONTROL_ROW;
export const SLOTS = 4;        // key-bar cells in a row; Back is always the last slot of the last row
const POCKET_TABS = 'Pocket tabs';
const KEYCOL = 64;             // the key column of the landscape layout
const CATALOG_WELL_BORDER = 2;
const DRAG = 4;                // layout pixels a finger moves before a tap is a drag

// The layout of a screen `devW` x `devH` device pixels: a whole scale k, so font pixels stay whole, and the size in
// layout pixels. The scale comes from the short side, so it does not change when the phone turns.
export function layoutOf(devW, devH) {
  const k = Math.max(1, Math.floor(Math.min(devW, devH) / POCKET_W));
  return { k, w: Math.floor(devW / k), h: Math.floor(devH / k) };
}

const join = (dir, name) => (dir ? dir + '/' : '') + name;
const catalogTop = (top, count, view) => Math.max(0, Math.min(top, count - view));
const TILE_OF = { audio: 'Player', video: 'Video', image: 'Image', note: 'Note' };

export class Pocket {
  #navigation = 0;

  // `history`: Back and the system back gesture go through the browser history (the site; one screen on the page).
  // `link`: a content path to open as the only tile; `stub`: { code, line } to show instead of any tile (main.js).
  constructor(requestDraw, { history = false, link = null, stub = null, toggleTheme = null } = {}) {
    this.requestDraw = () => {
      this.syncAddress();
      requestDraw();
    };
    this.toggleTheme = toggleTheme;
    this.useHistory = history;
    // What the desktop bodies read from their workspace.
    this.drawHeld = NO_KEYS;
    this.fullVideo = null;
    this.appBounds = null;
    this.videoBounds = null;

    // A link or a stub starts with no tiles: the loading screen or the stub is drawn until a tile opens.
    const bare = !!(link || stub);
    this.tiles = bare ? [] : ['Note'];     // the open tiles, in tab order
    this.recent = [...this.tiles];         // the same, the most recently active last: Back returns to the one before
    this.active = bare ? null : 'Note';
    this.stub = stub;
    this.loading = !!link && !stub;
    this.progress = new Set();
    this.msg = bare ? T.loading : P.start;
    this.full = false;         // the video or the game fills the screen
    this.fullInHistory = false;
    this.note = bare ? null : new NoteBody(this, HOME_NOTE);
    this.pmc = Object.assign(new FolderState(START_DIR), { cursor: 0, top: 0, view: 1 });
    this.players = { audio: null, video: null };
    this.image = null;
    this.app = null;
    this.hits = new Hits();
    this.down = null;
    if (!bare) this.changeDir(START_DIR);

    if (history) {
      // The history lives one page load: after a reload the page stands on an old tile's entry, so it goes back to
      // the entry of the first tile, and the next system back leaves the site.
      const state = window.history.state;
      const n = (state?.pocket || 1) + Number(!!state?.pocketFull);
      if (n > 1) window.history.go(1 - n);
      else {
        window.history.replaceState({ pocket: 1 }, '');
        this.syncAddress();
      }
      window.addEventListener('popstate', (e) => {
        // Forward (an entry with as many tiles or more) opens nothing back; only going back closes.
        if (this.fullInHistory) {
          this.fullInHistory = false;
          this.full = false;
        } else if ((e.state?.pocket ?? 1) < this.tiles.length) {
          if (this.full) { this.fullscreen(false); window.history.pushState({ pocket: this.tiles.length }, ''); }
          else if (this.active === 'pmc' && this.pmc.dir) { this.openRow(this.rows()[0]); window.history.pushState({ pocket: this.tiles.length }, ''); }
          else if (this.tiles.length > 1) this.closeActive();
        }
        this.requestDraw();
      });
    }
    if (this.loading) this.openLink(link);
  }

  // A share link: the folder is listed first, so pmc opened later starts there with the cursor on the file, then
  // exactly the linked tile opens (a folder: pmc).
  async openLink(link) {
    const navigation = ++this.#navigation;
    const r = await resolveLink(link);
    if (navigation !== this.#navigation) return;
    if (r.code) { this.showStub(r.code, r.name); return; }
    const applied = await this.changeDir(r.dir, r.kind === 'folder' ? undefined : r.entry.name, navigation);
    if (!applied || navigation !== this.#navigation) return;
    const row = r.kind === 'folder' ? null : this.rows().find((e) => e.name === r.entry.name);
    if (r.kind !== 'folder' && !row) { this.showStub(404, r.entry.name); return; }
    this.loading = false;
    this.msg = '';
    if (row) this.openRow(row); else this.open('pmc');
    this.requestDraw();
  }

  showStub(code, name) {
    this.loading = false;
    this.stub = { code, line: LINK_LINES[code] ? LINK_LINES[code](name) : ERRORS[code].line };
    this.requestDraw();
  }

  // ---- tiles ----

  activate(id) {
    this.recent = this.recent.filter((x) => x !== id);
    this.recent.push(id);
    this.active = id;
  }

  open(id) {
    if (!this.tiles.includes(id)) {
      const first = !this.tiles.length;
      this.tiles.push(id);
      if (this.useHistory) {
        const fullEntry = window.history.state?.pocketFull;
        // Leave the Full entry in place while the first tile loads and history returns to the page entry.
        if (!first || !fullEntry) {
          const replace = first || (fullEntry && !this.fullInHistory);
          window.history[replace ? 'replaceState' : 'pushState']({ pocket: this.tiles.length }, '');
        }
      }
    }
    this.activate(id);
  }

  // Back: through the history when this screen owns it, so the cell and the system gesture are one action.
  back() {
    if (!this.tiles.length) return;
    if (this.full) { this.fullscreen(false); return; }
    // In a folder, pmc's Back goes up, as Open on `..`; at the root it closes pmc.
    if (this.active === 'pmc' && this.pmc.dir) return this.openRow(this.rows()[0]);
    if (this.tiles.length === 1) { this.msg = P.lastTile; return; }
    if (this.useHistory && window.history.state && window.history.state.pocket > 1) window.history.back();
    else this.closeActive();
  }

  closeActive() {
    if (!this.tiles.length) return;
    if (this.tiles.length === 1) { this.msg = P.lastTile; return; }
    const id = this.active;
    const kind = id === 'Player' ? 'audio' : id === 'Video' ? 'video' : null;
    if (kind && this.players[kind]) { this.players[kind].dispose(); this.players[kind] = null; }
    if (id === 'Image' && this.image) { this.image.dispose(); this.image = null; }
    if (id === 'App' && this.app) { this.app.dispose(); this.app = null; }
    if (id === 'Note') this.note?.dispose();
    this.tiles =this.tiles.filter((x) => x !== id);
    this.recent = this.recent.filter((x) => x !== id);
    this.active = this.recent.at(-1);
    this.progress.add('close');
    this.msg = '';
  }

  // Shift+Q inside an app (app.js) closes its tile.
  closeApp(app) {
    if (app !== this.app) return;
    this.activate('App');
    this.back();
    this.requestDraw();
  }

  apps() { return this.app ? [this.app] : []; }

  // A playing video needs a frame at every animation frame (media.js: animated).
  animated() { return this.active === 'Video' && !!this.players.video && this.players.video.animated(); }

  // The tutorial marks: done, the next one, or none (markdown.js layout).
  progressOf(action) {
    if (this.progress.has(action.done)) return 'done';
    return POCKET_ACTIONS.find((a) => !this.progress.has(a.done)) === action ? 'next' : 'none';
  }

  // Full, for a video or a game: the frame fills the screen, Back (a tap on a video) leaves it. The browser's
  // fullscreen is asked for on the site only; an iPhone refuses it for a page, and the frame still fills the screen.
  fullscreen(on) {
    if (this.full === on || (on && this.fullInHistory)) return;
    this.full = on;
    if (!this.useHistory) return;
    if (!on) {
      if (this.fullInHistory) window.history.back();
      else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      return;
    }
    const fallback = () => {
      if (this.full && !this.fullInHistory && !document.fullscreenElement) {
        // Forward can leave the browser on an inactive Full entry. Reuse it for the next fallback.
        if (!window.history.state?.pocketFull) {
          window.history.pushState({ ...window.history.state, pocketFull: true }, '');
        }
        this.fullInHistory = true;
      }
    };
    if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(fallback);
    else fallback();
  }

  // Update the active history entry after the tile or file transition.
  syncAddress() {
    if (!this.useHistory || this.stub || this.loading || !this.active) return;
    const a = this.active;
    replaceAddress(a === 'pmc' ? this.pmc.dir : a === 'Note' ? this.note?.address : a === 'Image' ? this.image?.address
      : a === 'App' ? this.app?.address : this.players[a === 'Player' ? 'audio' : 'video']?.address);
  }

  // ---- pmc: one panel ----

  // Resets the viewport and puts the named row in view once the current listing arrives.
  async changeDir(dir, cursorName, navigation = ++this.#navigation) {
    const pm = this.pmc;
    pm.cursor = 0;
    pm.top = 0;
    const applied = await pm.open(dir);
    if (!applied || navigation !== this.#navigation) return false;
    const i = cursorName ? pm.rows().findIndex((r) => r.name === cursorName) : -1;
    if (i >= 0) { pm.cursor = i; pm.top = Math.max(0, i - pm.view + 1); }
    this.requestDraw();
    return true;
  }

  rows() { return this.pmc.rows(); }

  moveCursor(d) {
    const pm = this.pmc;
    const count = this.rows().length;
    const top = catalogTop(pm.top, count, pm.view);
    pm.cursor = Math.max(0, Math.min(count - 1, pm.cursor + d));
    if (pm.cursor < top) pm.top = pm.cursor;
    else if (pm.cursor >= top + pm.view) pm.top = pm.cursor - pm.view + 1;
  }

  // Opens the row: a folder in pmc, a file in the tile of its type (one tile per type, as on the desktop).
  openRow(e, autoplay = true) {
    const pm = this.pmc;
    const kind = kindOf(e);
    if (kind === 'up') {
      const parts = pm.dir.split('/');
      const left = parts.pop();
      return this.changeDir(parts.join('/'), left);
    }
    if (kind === 'folder') { this.progress.add('enter'); return this.changeDir(join(pm.dir, e.name)); }
    if (kind === 'app') {
      if (this.app) this.app.dispose();
      this.app = new AppPane(this, pm.dir, e.name);
      this.progress.add('app');
      this.open('App');
      this.msg = P.appRunning(e.name);
      return;
    }
    const tile = TILE_OF[kind];
    if (!tile) { this.msg = `${e.name}: ${T.noViewer}`; return; }
    this.progress.add('play');
    this.msg = '';
    if (kind === 'note') {
      this.note?.dispose();
      this.note = new NoteBody(this, join(pm.dir, e.name));
    } else {
      const set = setOf(pm.entries, kind);
      const index = Math.max(0, set.indexOf(e));
      if (kind === 'image') {
        if (this.image) this.image.open(pm.dir, set, index);
        else this.image = new ImageView(this, pm.dir, set, index);
      } else {
        const pl = this.players[kind];
        if (pl) { pl.open(pm.dir, set, index); if (!autoplay) pl.pause(); }
        else {
          const made = this.players[kind] = new Player(this, kind, pm.dir, set, index);
          if (autoplay) made.play();
        }
      }
    }
    this.open(tile);
  }

  // A state to start from, for the design system: `path` is a folder (ending in /) or a file under the content root.
  async go(path, { autoplay = true } = {}) {
    const navigation = ++this.#navigation;
    const parts = path.split('/').filter(Boolean);
    const file = path && !path.endsWith('/') ? parts.pop() : null;
    if (this.loading || this.stub) this.msg = '';
    this.loading = false;
    this.stub = null;
    this.open('pmc');
    const applied = await this.changeDir(parts.join('/'), file, navigation);
    if (!applied || navigation !== this.#navigation) return;
    if (file) {
      const row = this.pmc.entries?.find((e) => e.name === file);
      if (row) await this.openRow(row, autoplay);
    }
    this.requestDraw();
  }

  // Refresh the number of rows available to catalog navigation.
  prepareFrame(W, H) {
    if (this.full) return;
    const layout = this.frameLayout(W, H);
    if (!layout.start && this.active === 'pmc') this.pmc.view = this.catalogPageSize(layout.body);
    return layout;
  }

  // ---- drawing ----

  frameLayout(W, H) {
    const tile = { x: 0, y: 0, w: W, h: H };

    const start = this.stub || this.loading;   // no tile yet: the stub, or the screen of a link that loads
    const keys = start ? [] : this.keysOf(this.active);
    const tabs = tabsRect(tile);
    const msg = { ...tabs, y: tabs.y - CONTROL_GAP - MSG_H, h: MSG_H };
    const content = contentRect(tile);
    const bottom = msg.y - CONTROL_GAP;
    // Landscape uses a command column; in portrait Back stays in the last slot of the last row.
    const cells = [];   // [cell, rect]
    let body = { ...content, h: bottom - content.y };
    if (!start && W > H) {
      const [left, column] = splitRight(body, KEYCOL);
      body = left;
      keys.slice(0, -1).filter(Boolean).forEach((c, i) => {
        cells.push([c, { ...column, y: column.y + i * BAR, h: CONTROL_H }]);
      });
      cells.push([keys.at(-1), { ...column, y: bottom - CONTROL_H, h: CONTROL_H }]);
    } else if (!start) {
      const rows = Math.ceil(keys.length / SLOTS);
      const gap = equalCellGap(content.w, SLOTS);
      const pitch = CONTROL_H + gap;
      const keysY = bottom - rows * pitch + gap;
      body.h = keysY - CONTROL_GAP - body.y;
      keys.forEach((c, i) => {
        if (!c) return;
        const row = { ...content, y: keysY + Math.floor(i / SLOTS) * pitch, h: CONTROL_H };
        cells.push([c, rowCell(row, SLOTS, i % SLOTS, gap)]);
      });
    }

    return { tile, start, tabs, msg, cells, body };
  }

  // The outer frame may reach past the last whole layout pixel.
  render(p, W, H, screen = { x: 0, y: 0, w: W, h: H }, layout) {
    this.appBounds = this.videoBounds = null;
    const hits = this.hits = new Hits();
    const video = this.active === 'Video' && this.players.video;
    const game = this.active === 'App' && this.app;
    // Full covers the screen. A tap leaves video Full; Back or the system gesture leaves an app.
    if (this.full && (video || game)) {
      p.fill(screen.x, screen.y, screen.w, screen.h, C.crust);
      if (video) {
        this.videoBounds = screen;
        hits.add(screen, {
          click: () => this.fullscreen(false),
          accessible: { id: 'full-exit', label: 'Exit fullscreen' },
        });
      } else {
        this.appBounds = screen;
        hits.add(screen, { accessible: {
          id: 'full-exit', label: 'Exit fullscreen', activate: () => this.fullscreen(false),
        } });
      }
      return;
    }

    // The one tile: a raised frame over the whole screen, as a maximized tile.
    box(p, screen, true, C.win, TILE_BORDER);
    const { tile, start, tabs, msg, cells, body } = layout ?? this.frameLayout(W, H);
    this.titleBar(p, titleRect(tile));

    p.clip(body);
    hits.clip(body);
    if (start) this.drawStart(p, body);
    else if (this.active === 'Note') this.note.drawPocket(p, body, hits);
    else if (this.active === 'pmc') this.drawPmc(p, hits, body);
    else if (this.active === 'Player') this.drawMedia(p, hits, body, this.players.audio);
    else if (video) this.videoBounds = this.drawMedia(p, hits, body, video);
    else if (this.active === 'Image') this.image.drawPocket(p, body);
    else if (game) this.appBounds = game.drawPocket(p, body);
    hits.unclip();
    p.unclip();

    for (const [cell, r] of cells) keyBar(p, hits, r, [cell], NO_KEYS);
    const font = uiFont();
    box(p, msg, false, C.inset, style.fieldBorder);
    if (this.stub) {
      if (style.message.clipHint) p.clip(msg);
      this.drawHint(p, msg);
      if (style.message.clipHint) p.unclip();
    } else {
      const label = fitText(font, this.msg.replace(/[[\]]/g, ''), msg.w - 8);
      p.text(font, msg.x + 4, msg.y + Math.floor((msg.h - font.rows) / 2), label, C.bright);
    }
    // While a link loads nothing is tappable: the strip is drawn into a throwaway hit list.
    this.tabStrip(p, this.loading ? new Hits() : hits, tabs);
    // Every tappable thing looks pressed while the finger is on it, as on the desktop (workspace.js).
    const pr = this.down && !this.down.moved && this.down.pressed;
    const held = pr && hits.list.find((h) => h.on.click && h.r.x === pr.x && h.r.y === pr.y && h.r.w === pr.w && h.r.h === pr.h);
    const shape = held && this.shapes.find((q) => q.r.x === held.r.x && q.r.y === held.r.y && q.r.w === held.r.w && q.r.h === held.r.h);
    if (shape) shape.sunk(p);
    else if (held) drawPressedHit(p, held);
  }

  applyOverlays() {
    this.app?.place(this.appBounds);
    this.placeVideo(this.videoBounds);
  }

  // The body of the stub (a well with the code and its line) or, while a link loads, an empty well.
  drawStart(p, r) {
    const well = wellFrame(p, r, C.inset);
    if (!this.stub) return;
    p.text(VGA, well.x + 8, well.y + 8, String(this.stub.code), C.sel, 2);
    const font = uiFont();
    wrapText(font, this.stub.line, well.w - 16).forEach((s, i) => p.text(font, well.x + 8, well.y + 48 + i * 12, s, C.text));
  }

  // The stub's message line: P.stubHint with each [word] as a keycap, as markdown.js draws them.
  drawHint(p, msg) {
    const font = uiFont();
    const y = msg.y + Math.floor((msg.h - font.rows) / 2);
    let x = msg.x + 4;
    for (const s of P.stubHint.split(/(\[[^\]]*\])/)) {
      const cap = s.startsWith('[');
      const t = cap ? s.slice(1, -1) : s;
      const w = textWidth(font, t) + (cap ? 6 : 0);
      if (cap) box(p, { x, y: msg.y + 2, w, h: 10 }, true);
      p.text(font, x + (cap ? 3 : 0), y, t, C.bright);
      x += w;
    }
  }

  // The video is shown by its own element over the frame, as app.js shows an app's iframe: a phone's browser gave the
  // canvas black frames of a video that is not on the page (Android Chrome, 2026-11-09). `r` null hides it.
  placeVideo(r) {
    const el = this.players.video && this.players.video.element;
    if (!el) return;
    if (!r) { el.style.display = 'none'; return; }
    if (!el.parentNode) {
      el.style.cssText = 'position:absolute;object-fit:contain;pointer-events:none;';
      document.body.append(el);
    }
    el.style.display = 'block';
    el.style.backgroundColor = C.crust;
    placeOverlay(el.style, r);
  }

  title() {
    if (this.stub) return `${this.stub.code} ${ERRORS[this.stub.code].name}`;
    if (this.loading) return T.tile.File;
    const a = this.active;
    if (a === 'Note') return T.tile.Note + ' · ' + this.note.address.split('/').pop();
    if (a === 'Image' && this.image) return T.tile.Image + ' · ' + this.image.entry.name;
    if (a === 'App' && this.app) return T.tile.App + ' · ' + this.app.name;
    if (a === 'pmc') return P.ppmc;
    return T.tile[a] || a;
  }

  // The title bar: the tile's title on a plate over the dither, the theme button and clock on the right.
  titleBar(p, r) {
    const font = uiFont();
    titleBackdrop(p, r);
    const now = new Date();
    const time = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
    const [beforeClock, clock] = splitRight(r, textWidth(font, time) + 8);
    let title = beforeClock;
    if (this.toggleTheme) {
      const [leading, control] = splitRight(beforeClock, textWidth(RV, T.theme.default) + 2 * FIELD_TEXT_INSET);
      title = leading;
      button(p, this.hits, control, T.theme[theme], {
        id: 'theme', pressed: style.themeTogglePressed, accessibleLabel: T.theme['win-55'], click: this.toggleTheme,
      });
    }
    const inset = TITLE_LABEL_PAD + CONTROL_GAP;
    titleLabel(p, r, this.title(), inset, title.w - inset - TITLE_LABEL_PAD);
    wellFrame(p, clock, C.win, style.title.clockBorder);
    p.text(font, clock.x + 4, centeredY(clock, font.rows), time, C.text);
  }

  // The tab strip and the ppmc cell at the right. ppmc opens pmc; while
  // pmc is the current tile the cell is sunken and takes no tap.
  tabStrip(p, hits, r) {
    const cell = { x: r.x + r.w - 44, y: r.y, w: 44, h: r.h };
    const cellHit = { x: cell.x - 2, y: cell.y - 4, w: cell.w + 4, h: cell.h + 6 };
    // The sunken look of each tappable thing, found by its hit rectangle: a pressed tab or the ppmc cell is drawn
    // sunken by its own shape, not by its (larger) hit rectangle.
    this.shapes = [];
    let x = r.x + 2;
    // Too many tabs for the strip: all get the same narrower width and a cut name, so every tile keeps a tab.
    const names = this.tiles.map((id) => (id === 'pmc' ? P.ppmc : T.tile[id] || id));
    const fit = Math.floor((cell.x - 6 - x) / names.length) - 4;
    const font = uiFont();
    const widths = names.map((label) => tabWidth(font, label));
    const full = widths.reduce((s, w) => s + w + 4, 0) <= cell.x - 6 - x;
    for (const [i, id] of this.tiles.entries()) {
      const w = full ? widths[i] : fit;
      const active = id === this.active;
      const tab = { x, y: r.y, w, h: r.h };
      const rows = tileTab(p, tab, names[i], active);
      const nextX = x + w + 4;
      const last = i + 1 === names.length;
      const right = last ? Math.min(nextX + 2, cellHit.x) : nextX + (rows ? rows[0] - x : 0);
      const hit = { x, y: r.y - 2, w: right - x, h: r.h + 4 };
      // A seam follows the next tab's painted leading edge. Extend the first and last rows into the touch padding.
      const contains = rows && ((px, py) => {
        const row = Math.max(0, Math.min(rows.length - 1, Math.floor(py - tab.y)));
        const offset = rows[row] - tab.x;
        return (i === 0 || px >= rows[row]) && (last || px < nextX + offset);
      });
      hits.add(hit, {
        click: () => {
          if (id !== this.active) this.progress.add('switch');
          this.activate(id);
          this.msg = '';
        },
        accessible: { id: 'tab:' + id, label: names[i], group: POCKET_TABS, selected: active },
      }, contains);
      this.shapes.push({ r: hit, sunk: (q) => tileTab(q, tab, names[i], active, true) });
      x = nextX;
    }
    const here = this.active === 'pmc';
    const launcherButton = style.catalog.launcher === 'button';
    if (launcherButton) button(p, hits, cell, P.ppmc, { pressed: here });
    else {
      box(p, cell, !here, here ? C.inset : C.btn, 1);
      p.fill(cell.x + 3, cell.y + 2, textWidth(RV, P.ppmc) + 6, 10, C.dark);
      p.text(RV, cell.x + 6, cell.y + 3, P.ppmc, here ? C.dim : this.progress.has('open') ? C.bright : C.sel);
    }
    if (!here) {
      hits.add(cellHit, {
        click: () => {
          // From the stub: it goes, pmc opens at the root as the only tile.
          if (this.stub) { this.stub = null; this.changeDir(START_DIR); }
          this.open('pmc');
          this.progress.add('open');
          this.msg = P.pmcHint;
        },
        accessible: this.tiles.includes('pmc') ? undefined : { id: 'open-pmc', label: 'Open ' + P.ppmc },
      });
      this.shapes.push({ r: cellHit, sunk: (q) => {
        if (launcherButton) button(q, hits, cell, P.ppmc, { pressed: true });
        else q.bevel(cell, 2, false);
      } });
    }
  }

  // The key bars, SLOTS a row, null for an empty slot. The key is a symbol: a phone has no keyboard.
  // No volume and no seek cells: the phone has volume buttons, and the position slider seeks under the finger.
  // The players put their transport keys above Mute, Full (video) and Back.
  keysOf(id) {
    const c = (key, label, click, { id = label, pressed, accessibleLabel } = {}) => ({
      key, label, id, pressed, accessibleLabel, codes: [], click: () => { click(); this.requestDraw(); },
    });
    const full = () => c('F', 'Full', () => this.fullscreen(true), { pressed: this.full });
    const BACK = c('<', 'Back', () => this.back());
    if (id === 'pmc') {
      const cur = () => this.rows()[this.pmc.cursor];
      return [c('>', 'Open', () => cur() && this.openRow(cur())), c('^', 'Up', () => this.moveCursor(-1)),
        c('v', 'Down', () => this.moveCursor(1)), BACK];
    }
    if ((id === 'Player' || id === 'Video') && this.players[id === 'Player' ? 'audio' : 'video']) {
      const pl = this.players[id === 'Player' ? 'audio' : 'video'];
      const { muted, playing } = pl.snapshot();
      const mute = c('M', muted ? 'Unmute' : PLAYER_KEYS.mute.label, () => pl.toggleMute(), {
        id: 'mute', pressed: muted, accessibleLabel: PLAYER_KEYS.mute.label,
      });
      return [
        c('|<', 'Prev', () => pl.step(-1)),
        c(playing ? '|' : '>', playing ? 'Pause' : 'Play', () => pl.toggle(), {
          id: 'play', pressed: playing, accessibleLabel: PLAYER_KEYS.play.accessibleLabel,
        }),
        c('[]', 'Stop', () => pl.stop()),
        c('>|', 'Next', () => pl.step(1)),
        mute, id === 'Video' ? full() : null, null, BACK,
      ];
    }
    if (id === 'Image' && this.image) {
      return [c('<', 'Prev', () => this.image.step(-1)), c('>', 'Next', () => this.image.step(1)), null, BACK];
    }
    if (id === 'App' && this.app) {
      // Full only while the app loads or runs: a failed app has nothing to show.
      return [c('0', 'Restart', () => this.app.restart()), this.app.status !== 'error' ? full() : null, null, BACK];
    }
    // A note scrolls under the finger: Back alone.
    return [null, null, null, BACK];
  }

  catalogPageSize(r) {
    const { pocketListRow, pocketListHeader } = uiFont().lines;
    return Math.max(1, Math.floor((r.h - 2 * (BAR + CATALOG_WELL_BORDER) - pocketListHeader.height) / pocketListRow.height));
  }

  // pmc: the path, the list well with its columns, the status line with the folder's load bar.
  drawPmc(p, hits, r) {
    const pm = this.pmc;
    const font = uiFont();
    const { height: rowH, top: rowTop } = font.lines.pocketListRow;
    const { height: headH, top: headTop, fillHeight } = font.lines.pocketListHeader;
    const field = { ...r, h: CONTROL_H };
    box(p, field, false, C.inset, style.fieldBorder);
    p.text(font, field.x + 4, centeredY(field, font.rows),
      fitText(font, '/' + (pm.dir ? pm.dir + '/' : ''), field.w - 8), C.sel);

    const well = wellFrame(p, { ...r, y: r.y + BAR, h: r.h - 2 * BAR }, C.inset, CATALOG_WELL_BORDER);
    const sizeX = well.x + well.w - 6 * 7 - 4;
    p.fill(well.x, well.y, well.w, fillHeight, C.win);
    const hy = well.y + headTop;
    p.text(font, well.x + 4, hy, 'Name', C.bright);
    p.text(font, sizeX, hy, 'Size', C.bright);
    const all = this.rows();
    const view = this.catalogPageSize(r);
    const top = catalogTop(pm.top, all.length, view);
    for (let i = 0; i < view && top + i < all.length; i++) {
      const n = top + i, e = all[n], kind = kindOf(e);
      const row = { x: well.x, y: well.y + headH + i * rowH, w: well.w, h: rowH };
      const cur = n === pm.cursor;
      const ink = cur ? style.catalog.selectionInk : null;
      const y = row.y + rowTop;
      if (cur) p.fill(row.x, row.y, row.w, row.h, C.sel);
      p.text(font, row.x + 4, y, KIND[kind].code, catalogMarkerInk(kind, ink, cur));
      p.text(font, row.x + 20, y, fitText(font, e.name + (e.dir && !e.up && !isApp(e.name) ? '/' : ''), sizeX - row.x - 24), ink || C.text);
      const size = e.up ? 'UP--DIR' : e.dir ? 'SUB-DIR' : formatSize(e.size);
      p.text(font, sizeX, y, style.catalog.trimColumn ? fitText(font, size, 6 * 7) : size, ink || (e.dir || e.up ? C.dim : C.text));
      // A tap on a row puts the cursor there; a tap on the cursor opens it.
      const label = e.up ? 'Parent folder' : e.dir && !isApp(e.name) ? e.name + '/' : e.name;
      hits.add(row, {
        click: () => {
          if (cur) this.openRow(e);
          else { pm.cursor = n; this.msg = P.again(e.name); }
        },
        accessible: { id: 'row:' + pm.dir + '/' + e.name, label, current: cur },
      });
    }
    // Under the rows drawn: under `..` while a folder loads or fails.
    const listY = well.y + headH + (all.length - top) * rowH;
    if (pm.error) p.text(font, well.x + 4, listY + rowTop, T.folderError, C.red);
    else if (!pm.entries) p.text(font, well.x + 4, listY + rowTop, T.loading, C.dim);
    // A drag comes in steps of a few pixels: they add up until they make a whole row.
    hits.add(well, { scroll: (dy) => {
      pm.drag = (pm.drag || 0) + dy;
      const n = Math.trunc(pm.drag / rowH);
      if (!n) return;
      const count = this.rows().length;
      const current = catalogTop(pm.top, count, view);
      const next = catalogTop(current - n, count, view);
      if (next !== current) pm.top = next;
      pm.drag -= n * rowH;
    } });

    const status = { ...r, y: r.y + r.h - CONTROL_H, h: CONTROL_H };
    box(p, status, false, C.inset, style.fieldBorder);
    const e = all[pm.cursor];
    const files = (pm.entries || []).filter((x) => !x.dir).length;
    const info = e ? e.name + (e.dir || e.up ? '' : ' · ' + formatSize(e.size)) : '';
    statusContents(p, status, [info, files + ' files'].filter(Boolean).join(' · '), pm);
  }

  // The phone's now-playing well and Position slider sit above the playlist or fitted video frame.
  drawMedia(p, hits, r, pl) {
    const font = uiFont();
    const { listHeader, listRow } = font.lines;
    // Reserve 46 px for the Position slider and its margins, then the playlist header, two rows, frame and separator.
    const playlistH = listHeader.height + 2 * listRow.height + 5;
    const maxHeight = style.media.fitPocketAudio && pl.kind === 'audio' ? r.h - 46 - playlistH : Infinity;
    const h = pl.nowPlaying(p, r, { phone: true, maxHeight });
    const below = pl.seekBar(p, hits, { x: r.x + 2, y: r.y + h + 6, w: r.w - 4 }, true);
    const y = below + 6;
    const rest = { x: r.x, y, w: r.w, h: Math.max(0, r.y + r.h - y) };
    if (pl.kind === 'audio') { pl.playlist(p, hits, rest); return; }
    const frame = wellFrame(p, rest, C.crust, style.media.wellBorder);
    return frame.h > 0 ? frame : null;
  }

  // ---- input: a tap clicks, a drag scrolls, a press (the Position slider) follows the finger ----

  pointerDown(x, y) {
    const click = this.hits.find(x, y, 'click');
    this.down = { x, y, last: y, moved: false, drag: null, scroll: this.hits.find(x, y, 'scroll'), pressed: click && click.r };
    this.requestDraw();
    const pr = this.hits.find(x, y, 'press');
    if (pr) {
      const r = pr.on.press(x, y);
      this.down.drag = typeof r === 'function' ? r : (r && r.move) || (() => {});
      this.requestDraw();
    }
  }

  pointerMove(x, y) {
    const d = this.down;
    if (!d) return;
    if (d.drag) { d.drag(x, y); this.requestDraw(); return; }
    if (!d.moved && (Math.abs(y - d.y) > DRAG || Math.abs(x - d.x) > DRAG)) { d.moved = true; this.requestDraw(); }
    if (d.moved && d.scroll) { d.scroll.on.scroll(y - d.last); d.last = y; this.requestDraw(); }
  }

  pointerUp(x, y) {
    const d = this.down;
    this.down = null;
    if (!d) return;
    const h = !d.moved && !d.drag && this.hits.find(x, y, 'click');
    if (h) h.on.click(x, y);
    if (h || d.pressed) this.requestDraw();
  }

  // The browser took the touch (a system gesture, a second finger): nothing is clicked.
  cancel() {
    const pressed = this.down?.pressed;
    this.down = null;
    if (pressed) this.requestDraw();
  }

  // A mouse wheel, for a desktop that is shown the pocket version (the design system): it scrolls like a drag.
  wheel(x, y, dy) {
    const h = this.hits.find(x, y, 'scroll');
    if (!h) return false;
    const rowH = this.active === 'pmc' ? uiFont().lines.pocketListRow.height : ROW;
    h.on.scroll(-Math.sign(dy) * rowH * 3);
    return true;
  }
}
