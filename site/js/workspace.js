// The workspace: the tiles, their focus, the resize and move modes, dragging, the message line and the environment
// bar. Keys, pointers and the bar's cells all lead to the same commands here.
import {
  CONTROL_GAP, CONTROL_H, CONTROL_ROW, DESKTOP_BARS_H, DRAG_START, FIELD_TEXT_INSET,
  FRAME, PAD, PANE_MIN, TILE_BORDER, TITLE_ICON, TITLE_LABEL_PAD, VIEWPORT_MIN,
} from './metrics.js';
import * as L from './layout.js';
import { C, style, theme } from './theme.js';
import { RV, uiFont, textWidth, fitText } from './font.js';
import { Hits, box, button, drawPressedHit, NO_KEYS, keyRows, errorScreen, titleBackdrop, titleLabel } from './widgets.js';
import { ENV_CELLS, PLAYER_KEYS, T, TUTORIAL_ACTIONS, ERRORS, LINK_LINES } from './texts.js';
import { rasterRect, replaceAddress, view } from './view.js';
import { HOME_NOTE } from './config.js';
import { setOf, list, kindOf, resolveLink } from './catalog.js';
import { PmcPane } from './pmc.js';
import { NoteBody } from './note.js';
import { Player } from './media.js';
import { ImageView } from './image.js';
import { AppPane } from './app.js';

// The UI scales Shift+S cycles through.
export const SCALES = [1, 1.5, 2];
const ARROWS = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
const KEYS_MENU = { Enter: 'open-pmc', KeyR: 'resize', KeyF: 'maximize', KeyQ: 'close', KeyS: 'scale', F2: 'theme' };
const ENV_CELLS_WITH_THEME = [...ENV_CELLS.slice(0, -1), { command: 'theme' }, ENV_CELLS.at(-1)];
const TILE_MIN = PANE_MIN.generic;
const PANEL_INSET = 6;
const PANEL_H = PANEL_INSET + 30 + PAD + CONTROL_H + PAD; // position, gap, first command row and bottom padding
const PANEL_MS = 3000;     // the panel and the cursor hide after 3 s without movement or a player key
// The tile type for each kind of file: at most one tile of each.
const TYPE_OF = { audio: 'Player', video: 'Video', image: 'Image', note: 'Note' };  // the names are T.tile

// A file that is still loading, or a list that could not be read.
export class LoadingBody {
  constructor(ws) { this.ws = ws; this.minimum = TILE_MIN; }
  draw(p, r) {
    if (style.message.bodyBorder) box(p, r, false, C.inset, style.message.bodyBorder);
    p.text(uiFont(), r.x + 4, r.y + 4, T.loading, C.cov);
  }
  key() { return false; }
  dispose() {}
}

// `address`: the content path the address shows while this tile is focused (none: the address stays as it is).
export class MessageBody {
  constructor(text, address) { this.text = text; this.address = address; this.minimum = TILE_MIN; }
  draw(p, r) { p.fill(r.x, r.y, r.w, r.h, C.cb); p.text(RV, r.x + 6, r.y + 6, this.text, C.ct); }
  key() { return false; }
  dispose() {}
}

// A tile: a body in the layout, with its label and type.
let nextId = 1;
function makeTile(body, label, type) {
  return { id: 'p' + nextId++, body, label, type };
}

export class Workspace {
  // `link`: the content path of a link, which opens exactly one tile. `stub`: { code, line }, the error screen in place
  // of every tile. `history`: the focused tile's file is written into the address (the site; not the design system).
  constructor(requestDraw, { link = null, stub = null, history = false, toggleTheme = null } = {}) {
    this.requestDraw = () => {
      this.syncBrowser();
      requestDraw();
    };
    this.toggleTheme = toggleTheme;
    this.link = link;
    this.stub = stub;
    this.history = history;
    this.linkAt = null;        // { dir, name }: where the first pmc opens after a link, once
    this.panes = new Map();
    this.root = null;
    this.L = L.newLayout(null);
    this.focus = null;
    this.msg = '';
    this.mode = null;          // 'resize' | 'move' | null
    this.drag = null;          // { move(x, y), up(x, y) } while a press is held
    this.pressed = null;       // the rectangle of the click that is held: drawn sunken until the pointer is up
    this.held = new Set();     // KeyboardEvent.code of the keys that are down: key-bar cells are drawn sunken
    this.drawHeld = NO_KEYS;   // the held keys of the tile being drawn: only the focused tile gets `held`
    this.progress = new Set();
    this.hits = new Hits();
    this.tiles = [];           // { id, r }: the whole rectangle of every tile drawn in the last frame
    this.area = { x: PAD, y: PAD, w: 0, h: 0 };
    this.appBounds = new Map();
    this.fullVideo = null;     // the video Player shown alone in the browser's fullscreen
    this.panelFocused = false; // a keyboard user keeps the fullscreen commands visible
    this.panelUntil = 0;       // Date.now() before which the fullscreen panel shows
    this.point = null;         // the pointer's last position, for the panel
    this.screen = { w: 0, h: 0 };
    this.setup();
    this.syncBrowser();
  }

  // Start: the readme note on the left and pmc on the right, focused, 1:1. A link starts with its one tile, an error
  // stub with none.
  setup() {
    if (this.stub) return;
    if (this.link) { this.openLink(this.link); return; }
    const note = makeTile(new NoteBody(this, HOME_NOTE), T.tile.Note, 'Note');
    this.panes.set(note.id, note);
    const pmc = this.newPmcTile();
    this.L = L.newLayout(L.split('h', L.leaf([note.id]), L.leaf([pmc.id])));
    this.setFocus(pmc.id);
  }

  // ---- state -------------------------------------------------------------------------------

  tileOf(body) {
    for (const t of this.panes.values()) if (t.body === body) return t;
    return null;
  }

  minOf(id) {
    const t = this.panes.get(id);
    return t ? t.body.minimum || TILE_MIN : TILE_MIN;
  }

  // The title of a tile is the name of its application: pmc, Player, Video, Image, Note, or the app's folder name.
  titleOf(id) {
    const t = this.panes.get(id);
    return t ? t.label : '';
  }

  // Find a tile by type. Apps also match by name.
  tileOfType(type, name) {
    for (const t of this.panes.values()) if (t.type === type && (type !== 'App' || t.body.name === name)) return t;
    return null;
  }

  setFocus(id) {
    if (L.leafOf(this.L.root, id)) this.focus = id;
  }

  // Focuses a tile that is opened again: a maximized other tile would hide it, so the layout is restored first.
  reveal(id) {
    if (this.L.max && this.L.max !== id) this.L.max = null;
    this.setFocus(id);
  }

  focusByUser(id) {
    if (id !== this.focus) this.progress.add('focus');
    this.setFocus(id);
  }

  // Commands and asynchronous component updates publish the focused tile before requesting a frame.
  syncBrowser() {
    if (!this.history || this.stub) return;
    const title = this.titleOf(this.focus);
    if (document.title !== title) document.title = title;
    replaceAddress(this.panes.get(this.focus)?.body?.address);
  }

  // The state of a tutorial action: done, next (the first one not done), or none.
  progressOf(action) {
    if (this.progress.has(action.done)) return 'done';
    const next = TUTORIAL_ACTIONS.find((a) => !this.progress.has(a.done));
    return next === action ? 'next' : 'none';
  }

  // The layout placed for the current area, computed now; used by commands between draws.
  placed(area = this.area) {
    return L.place(this.L.root, area, (id) => this.minOf(id));
  }

  leafRectOf(id) {
    const leaf = L.leafOf(this.L.root, id);
    return this.placed().leaves.find((l) => l.node === leaf);
  }

  // The title of the first pane in a subtree, for messages.
  firstTitle(node) {
    const leaves = L.leavesOf(node);
    return this.titleOf(leaves[0]?.id);
  }

  // ---- commands ----------------------------------------------------------------------------

  focusDir(dir) {
    if (this.L.max) { this.msg = T.maximized; return; }
    const from = this.leafRectOf(this.focus);
    const next = L.neighborIn(this.placed().leaves, from, dir);
    if (!next) { this.msg = T.noTileThere; return; }
    this.focusByUser(next.node.id);
  }

  focusNext() {
    const leaves = L.leavesOf(this.L.root);
    const at = leaves.findIndex((l) => l.id === this.focus);
    const next = leaves[(at + 1) % leaves.length];
    this.focusByUser(next.id);
  }

  // pmc in a new tile; it starts in `dir` with the cursor on `name` when they are given.
  newPmcTile(dir, name) {
    const tile = makeTile(null, T.tile.pmc, 'pmc');
    this.panes.set(tile.id, tile);
    this.fillTile(tile, new PmcPane(this, dir, name), 'pmc');
    return tile;
  }

  // A link: one tile, the whole layout, focused. It loads until the link is resolved, then takes the viewer of what the
  // link names (a folder: pmc; an .exe folder: the app). A link that cannot open gives the stub.
  openLink(path) {
    const tile = makeTile(new LoadingBody(this), T.tile.File, 'File');
    this.panes.set(tile.id, tile);
    this.L = L.newLayout(L.leaf([tile.id]));
    this.setFocus(tile.id);
    resolveLink(path).then((r) => {
      // The tile can be closed while the folder is listed (Shift+Enter opened pmc beside it): then nothing is made.
      if (!this.panes.has(tile.id)) return;
      if (r.code) { this.showStub(r.code, r.name); return; }
      if (r.kind === 'folder') {
        tile.label = T.tile.pmc;
        this.fillTile(tile, new PmcPane(this, path), 'pmc');
        return;
      }
      this.linkAt = { dir: r.dir, name: r.entry.name };
      if (r.kind === 'app') {
        tile.label = r.entry.name;
        this.fillTile(tile, new AppPane(this, r.dir, r.entry.name), 'App');
        return;
      }
      const type = TYPE_OF[r.kind];
      Object.assign(tile, { label: T.tile[type], type });
      this.showFile(tile, type, r.kind, r.dir, r.entry, true);
    });
  }

  // Replaces every tile with the error stub of a link that cannot open; the link's 404 and 415 name its file.
  showStub(code, name) {
    for (const t of this.panes.values()) if (t.body.dispose) t.body.dispose();
    this.panes.clear();
    this.L = L.newLayout(null);
    this.focus = null;
    this.stub = { code, line: LINK_LINES[code] ? LINK_LINES[code](name) : ERRORS[code].line };
    this.requestDraw();
  }

  // Shift+Enter: the focus goes to pmc, or pmc opens in a new tile beside the focused one when there is none.
  openPmcHere() {
    const pmc = this.tileOfType('pmc');
    if (pmc) {
      this.reveal(pmc.id);
    } else {
      if (this.L.max) { this.msg = T.maximized; return; }
      // After a link, pmc opens in the linked file's folder with the cursor on the file; later it starts as usual.
      const at = this.linkAt;
      this.linkAt = null;
      const tile = this.newPmcTile(at && at.dir, at && at.name);
      L.addBeside(this.L, L.leafOf(this.L.root, this.focus), 'h', L.leaf([tile.id]), true);
      this.setFocus(tile.id);
    }
    this.progress.add('open');
  }

  fillTile(tile, body, type) {
    if (tile.body && tile.body.dispose) tile.body.dispose();
    tile.body = body;
    tile.type = type;
    if (body instanceof PmcPane) body.id = tile.id;
    this.requestDraw();
  }

  // Ctrl+Shift+arrows: the focused tile moves past its neighbor in that direction.
  moveDir(dir) {
    if (this.L.max) { this.msg = T.maximized; return false; }
    const from = this.leafRectOf(this.focus);
    const target = L.neighborIn(this.placed().leaves, from, dir);
    if (!target) { this.msg = T.noTileThere; return false; }
    const moved = L.movePane(this.L, this.focus, target.node, dir);
    if (moved) this.progress.add('move');
    return moved;
  }

  startMove() {
    if (this.panes.size < 2) { this.msg = T.onlyOneTile; return; }
    this.mode = 'move';
    this.msg = T.moveHint;
  }

  startResize() {
    if (this.panes.size < 2) { this.msg = T.onlyOneTile; return; }
    this.mode = 'resize';
    this.msg = T.resizeHint;
  }

  // Moves the border an arrow points at by px. A border stops at the minimum of either side and says so.
  resizeBy(dir, px) {
    if (this.L.max) { this.msg = T.maximized; return; }
    const target = L.resizeTarget(this.L.root, this.focus, dir);
    if (!target) { this.msg = T.noBorderThere; return; }
    const info = this.placed().splits.find((s) => s.node === target.node);
    if (!info) return;
    const horizontal = target.node.axis === 'h';
    const want = info.size + target.sign * px;
    const size = Math.min(Math.max(want, info.minA), info.avail - info.minB);
    if (size !== want) this.minimumMessage(want < info.minA, target.node, info, horizontal);
    target.node.ratio = size / info.avail;
    if (size === info.size) return;
    this.progress.add('resize');
  }

  // Says whose minimum stops a border: the first part of the split, or the second.
  minimumMessage(first, node, info, horizontal) {
    const side = first ? node.a : node.b;
    const title = this.firstTitle(side);
    const min = first ? info.minA : info.minB;
    this.msg = horizontal ? T.minWidth(title, min) : T.minHeight(title, min);
  }

  toggleMaximize() {
    this.L.max = this.L.max === this.focus ? null : this.focus;
    this.progress.add('maximize');
  }

  // An app's or a video's tile goes to the browser's fullscreen; any other tile is maximized in the workspace.
  // A body's fullscreen() returns false when it has none (an audio Player). In fullscreen, the video comes back.
  fullscreenOrMaximize() {
    if (this.fullVideo) { this.fullVideo.fullscreen(); return; }
    const tile = this.panes.get(this.focus);
    if (!(tile && tile.body && tile.body.fullscreen && tile.body.fullscreen() !== false)) this.toggleMaximize();
  }

  // ---- the fullscreen video ------------------------------------------------------------------

  // The panel over the bottom of the frame shows for 3 s more; a timer draws the frame that hides it.
  showPanel() {
    this.panelUntil = Date.now() + PANEL_MS;
    setTimeout(this.requestDraw, PANEL_MS);
    this.requestDraw();
  }

  panelRect() {
    const rows = this.fullVideo ? keyRows(this.fullVideo.cells(), this.screen.w - 2 * PANEL_INSET) : 1;
    const h = PANEL_H + CONTROL_ROW * (rows - 1);
    return { x: 0, y: this.screen.h - h, w: this.screen.w, h };
  }

  // The panel stays visible while it has keyboard focus or the pointer is over it.
  panelShown(now = Date.now()) {
    const r = this.panelRect(), q = this.point;
    return this.panelFocused || now < this.panelUntil || (!!q && q.x >= r.x && q.y >= r.y && q.x < r.x + r.w && q.y < r.y + r.h);
  }

  // The cursor hides with the panel, only in fullscreen.
  cursorHidden() {
    return !!this.fullVideo && !this.panelShown();
  }

  // A double click on a video's frame, or anywhere in fullscreen but on the shown panel, toggles the fullscreen.
  // Its two presses have already focused the tile (pointerDown).
  doubleClick(x, y) {
    const inside = (r) => !!r && x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;
    if (this.fullVideo) {
      if (this.panelShown() && inside(this.panelRect())) return false;
      this.fullVideo.fullscreen();
      return true;
    }
    for (const { id } of this.tiles) {
      const body = this.panes.get(id).body;
      if (body instanceof Player && body.kind === 'video' && inside(body.frameRect)) {
        body.fullscreen();
        return true;
      }
    }
    return false;
  }

  // Shift+Q, the X of the title bar, or the close key inside an app: the focused tile goes, its neighbor takes focus.
  closeFocus() {
    if (this.panes.size === 1) { this.msg = T.onlyOneTile; return; }
    const id = this.focus;
    const from = this.leafRectOf(id);
    const leaves = this.placed().leaves;
    const next = ['right', 'left', 'down', 'up'].map((dir) => L.neighborIn(leaves, from, dir)).find(Boolean);
    const tile = this.panes.get(id);
    L.removePane(this.L, id);
    this.panes.delete(id);
    if (tile.body.dispose) tile.body.dispose();
    this.focus = next?.node.id ?? this.firstId();
    this.setFocus(this.focus);
    this.progress.add('close');
  }

  firstId() {
    return L.paneIds(this.L.root)[0];
  }

  closeApp(app) {
    const tile = this.tileOf(app);
    if (tile) { this.focus = tile.id; this.closeFocus(); this.requestDraw(); }
  }

  // A new tile goes to the right of pmc's tile; with no pmc tile (nor a focused one) it is the whole layout.
  placeTile(pmc, tile) {
    const at = this.L.root && (L.leafOf(this.L.root, pmc.id) || L.leafOf(this.L.root, this.focus));
    if (at) {
      L.addBeside(this.L, at, 'h', L.leaf([tile.id]), true);
    } else {
      this.L = L.newLayout(L.leaf([tile.id]));
      this.setFocus(tile.id);
    }
  }

  // Opens a file in the tile of its type: an open one is focused and shows the file, else a new tile opens to the
  // right of pmc's tile. A viewer with open(dir, set, index) keeps its body; any other gets a new one.
  openFile(pmc, dir, item) {
    const kind = kindOf(item);
    const type = TYPE_OF[kind] || 'File';
    let tile = TYPE_OF[kind] && this.tileOfType(type);
    if (tile) {
      this.reveal(tile.id);
    } else {
      tile = makeTile(new LoadingBody(this), T.tile[type], type);
      this.panes.set(tile.id, tile);
      this.placeTile(pmc, tile);
    }
    this.requestDraw();
    this.showFile(tile, type, kind, dir, item);
  }

  // Puts the viewer of a file into its tile. `play`: a track or a video starts at once, if the browser allows it.
  showFile(tile, type, kind, dir, item, play = false) {
    const path = (dir ? dir + '/' : '') + item.name;
    if (kind === 'audio' || kind === 'video' || kind === 'image') {
      list(dir).then((entries) => {
        // A listing can arrive after the tile was closed: then nothing is made.
        if (!this.panes.has(tile.id)) return;
        const set = setOf(entries, kind);
        const index = Math.max(0, set.indexOf(item));
        if (tile.body.open) tile.body.open(dir, set, index);
        else this.fillTile(tile, kind === 'image' ? new ImageView(this, dir, set, index) : new Player(this, kind, dir, set, index), type);
        if (play && kind !== 'image') tile.body.play();
      }).catch(() => { if (this.panes.has(tile.id)) this.fillTile(tile, new MessageBody(T.loadError + path), type); });
    } else if (kind === 'note') {
      this.fillTile(tile, new NoteBody(this, path), type);
    } else {
      this.fillTile(tile, new MessageBody(T.noViewer, path), type);
    }
  }

  // Opens an app in a new tile to the right of pmc's tile, or focuses the tile of the same app.
  openApp(pmc, dir, name) {
    const open = this.tileOfType('App', name);
    if (open) { this.reveal(open.id); this.requestDraw(); return; }
    const tile = makeTile(new AppPane(this, dir, name), name, 'App');
    this.panes.set(tile.id, tile);
    this.placeTile(pmc, tile);
    this.requestDraw();
  }

  // True while something needs a frame at every animation frame: a playing video.
  animated() {
    for (const t of this.panes.values()) {
      if (t.body.animated && t.body.animated()) return true;
      if (t.body instanceof PmcPane && t.body.quick && t.body.quick.view.animated && t.body.quick.view.animated()) return true;
    }
    return false;
  }

  // Every app on screen: the app tiles, and the app shown in a pmc quick view. Used for messages and hiding.
  apps() {
    const list = [];
    for (const t of this.panes.values()) {
      if (t.body instanceof AppPane) list.push(t.body);
    }
    return list;
  }

  // Focuses the tile of an app, when its frame is clicked (the click goes into the frame, not the canvas).
  focusApp(frame) {
    const tile = [...this.panes.values()].find((t) => t.body instanceof AppPane && t.body.ownsFrame(frame));
    if (tile) this.focusByUser(tile.id);
  }

  // Shift+S: the UI scale goes 1x, 1.5x, 2x and back. A scale the window cannot hold is skipped, with its size in the
  // message; the cycle goes on to the next one (1x always fits).
  cycleScale() {
    let skipped = '';
    let next = view.ui;
    do {
      next = SCALES[(SCALES.indexOf(next) + 1) % SCALES.length];
      if (this.fitsScale(next)) break;
      const m = this.minimum();
      skipped = `${T.scaleNeeds(next)} ${Math.ceil(m.w * next / view.dpr)}x${Math.ceil(m.h * next / view.dpr)}`;
    } while (next !== 1);
    view.ui = next;
    this.msg = skipped || `${T.scaleNow} ${next}x`;
  }

  // The largest scale of SCALES the window holds, else 1.
  largestScale() {
    return [...SCALES].reverse().find((s) => this.fitsScale(s)) ?? 1;
  }

  // Whether the layout fits the window at a UI scale: the window in layout pixels is at least the minimum.
  fitsScale(ui) {
    const m = this.minimum();
    return innerWidth * view.dpr / ui >= m.w && innerHeight * view.dpr / ui >= m.h;
  }

  // The smallest window the current layout fits in: the layout's minimum plus the margins and the bars.
  minimum() {
    const m = (this.L.root && L.minSize(this.L.root, (id) => this.minOf(id))) || { w: 0, h: 0 };
    return {
      w: Math.max(VIEWPORT_MIN.w, m.w + 2 * PAD),
      h: Math.max(VIEWPORT_MIN.h, m.h + 2 * PAD + DESKTOP_BARS_H),
    };
  }

  // ---- keys --------------------------------------------------------------------------------

  // Returns true if the key was used. Shift combinations are the environment's; the rest go to the focused tile.
  key(e) {
    const k = e.code;
    // The stub has one key: Enter returns to the start screen.
    if (this.stub) {
      if (k !== 'Enter') return false;
      if (!e.repeat) location.assign('/');
      return true;
    }
    // While a title bar is held, the only key is Escape, which cancels the drag; other keys wait for the drop.
    if (this.drag) {
      if (k === 'Escape') { this.drag = null; this.msg = ''; }
      return true;
    }
    if (this.fullVideo) return this.fullKey(e);
    if (this.mode === 'resize' || this.mode === 'move') return this.modeKey(e);
    const shift = e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey;
    const ctrlShift = e.shiftKey && e.ctrlKey && !e.altKey && !e.metaKey;
    if (ctrlShift && ARROWS[k]) { this.moveDir(ARROWS[k]); return true; }
    if (shift && ARROWS[k]) { this.msg = ''; this.focusDir(ARROWS[k]); return true; }
    if (shift && k === 'Digit0') {
      const body = this.panes.get(this.focus)?.body;
      if (body instanceof AppPane) { if (!e.repeat) body.restart(); return true; }
    }
    if (shift && KEYS_MENU[k]) {
      if (e.repeat) return true;
      this.msg = '';
      this.command(KEYS_MENU[k]);
      return true;
    }
    this.msg = '';
    const tile = this.panes.get(this.focus);
    if (!tile || !tile.body.key) return false;
    return tile.body.key(e) || false;
  }

  // Keys in the video's fullscreen: the layout is hidden, so Shift+F leaves, Shift+Q closes the video's own tile, every
  // other Shift or Ctrl+Shift combination is swallowed. The rest go to the player and show the panel for 3 s.
  fullKey(e) {
    if (e.shiftKey) {
      const plain = !e.ctrlKey && !e.altKey && !e.metaKey;
      if (plain && !e.repeat && e.code === 'KeyF') this.fullVideo.fullscreen();
      else if (plain && !e.repeat && e.code === 'KeyQ') {
        const tile = this.tileOf(this.fullVideo);
        if (tile) { this.focus = tile.id; this.closeFocus(); }
      }
      this.requestDraw();
      return true;
    }
    const used = this.fullVideo.key(e);
    if (used) this.showPanel();
    return used;
  }

  modeKey(e) {
    const k = e.code;
    if (k === 'Enter' || k === 'Escape') { this.mode = null; this.msg = ''; return true; }
    if (!ARROWS[k]) return true;
    if (this.mode === 'resize') this.resizeBy(ARROWS[k], FRAME);
    else this.moveDir(ARROWS[k]);
    if (this.mode === 'move' && this.L.max === null) this.msg = T.moveHint;
    return true;
  }

  command(name) {
    const actions = {
      'open-pmc': () => this.openPmcHere(),
      'resize': () => this.startResize(),
      'maximize': () => this.fullscreenOrMaximize(),
      'close': () => this.closeFocus(),
      'focus': () => this.focusNext(),
      'move': () => this.startMove(),
      'scale': () => this.cycleScale(),
      'theme': () => this.toggleTheme?.(),
    };
    if (actions[name]) actions[name]();
    this.requestDraw();
  }

  // ---- pointer -----------------------------------------------------------------------------

  // A press inside a tile focuses it first, whatever widget of the tile takes the press; a border or the bars focus
  // nothing. Then the press goes to the topmost widget under the point: its press handler starts a drag, or its
  // click runs at once. A press anywhere also ends a resize or move mode.
  prepareActivation(x, y) {
    this.mode = null;
    this.msg = '';
    const tile = this.tiles.find(({ r }) => L.inside(r, x, y));
    if (tile) this.focusByUser(tile.id);
  }

  pointerDown(x, y, canvasOrigin) {
    this.prepareActivation(x, y);
    const top = this.hits.at(x, y, ({ r, on }) =>
      on.titleButton ? insideTitleButton(r, x, y, canvasOrigin) : L.inside(r, x, y));
    if (top && top.on.press) this.drag = normalizeDrag(top.on.press(x, y));
    else if (top && top.on.click) { this.pressed = top.r; top.on.click(x, y); }
    this.requestDraw();
  }

  pointerMove(x, y) {
    this.point = { x, y };
    if (this.fullVideo) this.showPanel();
    if (!this.drag || !this.drag.move) return;
    this.drag.move(x, y);
    this.requestDraw();
  }

  pointerUp(x, y) {
    if (this.drag && this.drag.up) this.drag.up(x, y);
    this.drag = null;
    this.pressed = null;
    this.requestDraw();
  }

  wheel(x, y, dy) {
    const h = this.hits.find(x, y, 'wheel');
    if (!h) return false;
    h.on.wheel(dy);
    return true;
  }

  // A title bar: a click focuses, a drag past DRAG_START moves the tile to where it is dropped.
  tileDrag(id, x0, y0) {
    let moved = false;
    const dropAt = (leaves, point) => {
      if (!moved || this.L.max) return null;
      return L.dropTarget(leaves.filter(({ node }) => node.id !== id), point.x, point.y);
    };
    return {
      dropAt,
      move: (x, y) => {
        if (!moved && Math.hypot(x - x0, y - y0) > DRAG_START) { moved = true; this.msg = T.dragHint; }
      },
      up: (x, y) => {
        if (!moved) { this.focusByUser(id); return; }
        const drop = dropAt(this.placed(this.desktopLayout().tiles).leaves, { x, y });
        this.msg = '';
        if (drop && L.movePane(this.L, id, drop.leaf, drop.side)) {
          this.progress.add('move');
          this.setFocus(id);
        }
      },
    };
  }

  // A border: dragged, it moves the split's ratio; it stops at the minimum of either side.
  borderDrag(info, y0) {
    const { node } = info;
    const horizontal = node.axis === 'h';
    const axis = horizontal ? 'x' : 'y';
    const dynamic = !horizontal && style.desktop.themeInCommands;
    const offset = dynamic ? y0 - info.rect.y - info.size : 0;
    const splitFor = (showMessage) => dynamic
      ? this.placed(this.desktopLayout(showMessage).tiles).splits.find((split) => split.node === node)
      : info;
    const resize = (pos, reportMinimum) => {
      let split = splitFor(false);
      if (!split) return;
      const want = pos - split.rect[axis] - offset;
      const belowMinimum = want < split.minA;
      // Test against the space without a message, then clamp to the space the next frame will draw.
      if (reportMinimum && (belowMinimum || want > split.avail - split.minB)) {
        this.minimumMessage(belowMinimum, node, split, horizontal);
        split = splitFor(true);
      } else {
        this.msg = '';
      }
      const size = Math.min(Math.max(pos - split.rect[axis] - offset, split.minA), split.avail - split.minB);
      node.ratio = size / split.avail;
    };
    if (dynamic && this.area.h !== this.desktopLayout(false).tiles.h) resize(y0, false);
    return {
      move: (x, y) => {
        resize(horizontal ? x : y, true);
        this.progress.add('resize');
        this.requestDraw();
      },
    };
  }

  // ---- drawing -----------------------------------------------------------------------------

  desktopLayout(showMessage = Boolean(this.msg)) {
    const { w, h } = this.screen;
    return L.desktopRects(w, h, !style.desktop.themeInCommands || showMessage);
  }

  render(p, W, H) {
    this.hits = new Hits();
    this.tiles = [];
    if (this.stub || this.fullVideo) this.appBounds.clear();
    this.screen = { w: W, h: H };
    if (this.stub) {
      errorScreen(p, this.hits, this.screen, this.stub, this.held, () => location.assign('/'));
    } else if (this.fullVideo && this.tileOf(this.fullVideo)) {
      this.renderFullVideo(p);
    } else {
      const rects = this.desktopLayout();
      this.renderTiles(p, rects.tiles);
      if (!this.fullVideo) this.drawBars(p, rects);
    }
    // Repaint the held control with its pressed appearance.
    const held = this.pressed && this.hits.list.find((h) => h.on.click && sameRect(h.r, this.pressed));
    if (held) drawPressedHit(p, held);
  }

  // An app whose tile has no rectangle in the current frame is hidden.
  applyOverlays(visible = true) {
    for (const app of this.apps()) app.place(visible ? this.appBounds.get(app) : null);
  }

  // Only the video frame, fitted, on black; while the panel shows, the position and the key bar over its bottom.
  renderFullVideo(p) {
    const v = this.fullVideo;
    const frame = p.bounds();
    p.fill(frame.x, frame.y, frame.w, frame.h, C.crust);
    v.drawFrame(p, frame);
    if (!this.panelShown()) {
      this.hits.add(frame, { accessible: {
        id: 'key:Shift+F', label: PLAYER_KEYS.full.accessibleLabel, pressed: true, activate: () => v.fullscreen(),
      } });
      return;
    }
    const r = this.panelRect();
    p.fill(r.x, r.y, r.w, r.h, C.win);
    p.bevel(r, 1, true);
    const rail = { x: r.x + PANEL_INSET, w: r.w - 2 * PANEL_INSET };
    const end = v.seekBar(p, this.hits, { ...rail, y: r.y + PANEL_INSET });
    this.drawHeld = this.held;
    const commandsY = end + PAD;
    v.keys(p, this.hits, { ...rail, y: commandsY, h: r.y + r.h - PAD - commandsY });
  }

  renderTiles(p, area) {
    this.appBounds.clear();
    const bounds = p.bounds();
    p.fill(bounds.x, bounds.y, bounds.w, bounds.h, C.dark);
    this.area = area;
    const placed = this.placed();
    this.layoutSplits = placed.splits;
    const maxed = this.L.max && this.panes.has(this.L.max) ? this.L.max : null;
    const leaves = maxed ? placed.leaves.filter((l) => l.node.id === maxed).map((l) => ({ ...l, rect: this.area })) : placed.leaves;
    for (const l of leaves) this.drawLeaf(p, l.node, l.rect);
    if (!maxed) {
      for (const s of placed.splitters) {
        const info = placed.splits.find((i) => i.node === s.node);
        this.hits.add(s.rect, { press: (_, y) => this.borderDrag(info, y) });
      }
    }
    const drop = this.drag?.dropAt?.(leaves, this.point);
    if (drop) {
      const r = L.dropPreview(drop);
      p.dither({ x: r.x, y: r.y, w: r.w, h: r.h }, C.win, C.sel);
    }
  }

  // A tile is drawn in order: its frame, the click that focuses it, the title bar, then its body.
  // A hit added later lies on top, so the focusing click comes before everything inside the tile.
  drawLeaf(p, node, rect) {
    const id = node.id;
    const tile = this.panes.get(id);
    this.tiles.push({ id, r: rect });
    box(p, rect, true, C.win, TILE_BORDER);
    if (id === this.focus) this.focusRing(p, rect);
    this.hits.add(rect, { click: () => this.focusByUser(id) });
    this.hits.clip(rect);
    const titleR = L.titleRect(rect);
    titleBackdrop(p, titleR);
    this.hits.scope = id;
    this.titleBar(p, id, titleR);
    this.hits.unclip();
    const content = L.contentRect(rect);
    p.clip(content);
    this.hits.clip(content);
    this.drawHeld = id === this.focus ? this.held : NO_KEYS;
    const overlay = tile.body.draw(p, content, this.hits, id === this.focus);
    if (tile.body instanceof AppPane && overlay) this.appBounds.set(tile.body, overlay);
    this.hits.unclip();
    p.unclip();
    this.hits.scope = '';
  }

  // The focus ring fits in the gap around the tile.
  focusRing(p, r) {
    p.fill(r.x - 2, r.y - 2, r.w + 4, 2, style.focus);
    p.fill(r.x - 2, r.y + r.h, r.w + 4, 2, style.focus);
    p.fill(r.x - 2, r.y, 2, r.h, style.focus);
    p.fill(r.x + r.w, r.y, 2, r.h, style.focus);
  }

  // The title bar: the drag area first, then the buttons on top of it: X and M.
  titleBar(p, id, titleR) {
    this.hits.add(titleR, { press: (x, y) => this.tileDrag(id, x, y) });
    const scale = p.dpr;
    const [left, top, width, height] = rasterRect(titleR.x, titleR.y, titleR.w, titleR.h, scale);
    const size = Math.round(TITLE_ICON * scale);
    const inset = Math.floor((height - size) / 2);
    const close = { x: (left + inset) / scale, y: (top + inset) / scale, w: size / scale, h: size / scale };
    const max = { ...close, x: (left + width - inset - size) / scale };
    const labelInset = (inset + size) / scale + CONTROL_GAP + TITLE_LABEL_PAD;
    titleLabel(p, titleR, this.titleOf(id), labelInset, titleR.w - 2 * labelInset);
    this.iconBox(p, close, 'X', false);
    const tile = this.panes.get(id);
    const app = tile.body instanceof AppPane;
    const video = tile.body instanceof Player && tile.body.kind === 'video';
    const pressed = app ? tile.body.fullscreenActive : video ? this.fullVideo === tile.body : this.L.max === id;
    const maxLabel = app || video ? 'Fullscreen' : 'Maximize';
    this.iconBox(p, max, 'M', pressed);
    this.hits.add(close, {
      titleButton: true,
      click: () => { this.focusByUser(id); this.closeFocus(); this.requestDraw(); },
      accessible: { id: 'close', label: 'Close ' + tile.label },
    });
    this.hits.add(max, {
      titleButton: true,
      click: () => { this.focusByUser(id); this.fullscreenOrMaximize(); this.requestDraw(); },
      accessible: {
        id: 'maximize', label: maxLabel + ' ' + tile.label, pressed,
      },
    });
  }

  iconBox(p, r, label, pressed) {
    box(p, r, !pressed, pressed ? style.button.pressedFill ?? C.win : C.win, style.controlBorder);
    // X and M each have 5 by 7 pixels of ink in the RV bitmap.
    const x = r.x + (r.w - 5) / 2;
    const y = r.y + (r.h - 7) / 2;
    p.text(RV, x, y, label, pressed ? C.sel : C.bright);
  }

  // The message line and the environment bar at the bottom of the window.
  drawBars(p, { message, commands }) {
    const { themeInCommands } = style.desktop;
    const drawTheme = (r) => {
      const label = T.themeWithShortcut(T.theme[theme]);
      button(p, this.hits, r, label, {
        id: 'theme', pressed: style.themeTogglePressed, accessibleLabel: T.theme['win-55'], click: () => this.command('theme'),
      });
    };
    let msg = message;
    if (msg && this.toggleTheme && !themeInCommands) {
      const w = textWidth(RV, T.themeWithShortcut(T.theme.default)) + 2 * FIELD_TEXT_INSET;
      const [leading, control] = L.splitRight(msg, w);
      msg = leading;
      drawTheme(control);
    }
    const font = uiFont();
    if (msg) {
      box(p, msg, false, C.inset, style.fieldBorder);
      if (this.msg) {
        const label = fitText(font, this.msg, msg.w - 2 * FIELD_TEXT_INSET);
        p.text(font, msg.x + FIELD_TEXT_INSET, L.centeredY(msg, font.rows), label, C.bright);
      }
    }
    const cells = themeInCommands && this.toggleTheme ? ENV_CELLS_WITH_THEME : ENV_CELLS;
    const has = (...codes) => codes.some((c) => this.held.has(c));
    cells.forEach((c, i) => {
      const r = L.rowCell(commands, cells.length, i);
      if (c.command === 'theme') { drawTheme(r); return; }
      const { w } = r;
      const pressed = c.command === 'resize' || c.command === 'move' ? this.mode === c.command : undefined;
      const down = pressed || (has('ShiftLeft', 'ShiftRight') && has(...c.codes) && has('ControlLeft', 'ControlRight') === !!c.ctrl);
      box(p, r, !down, down ? style.button.pressedFill ?? C.win : C.win, style.controlBorder);
      // The key and the label are cut to the cell, so a narrow window (or UI scale 2x) never runs one into the next.
      const key = fitText(font, c.key, w - 8);
      const kw = textWidth(font, key);
      const y = L.centeredY(r, font.rows);
      p.text(font, r.x + 4, y, key, C.sel);
      p.text(font, r.x + 6 + kw, y, fitText(font, c.label, Math.max(0, w - kw - 12)), C.text);
      this.hits.add(r, {
        click: () => this.command(c.command),
        accessible: { id: 'command:' + c.command, label: c.label, pressed },
      });
    });
  }
}

function insideTitleButton(r, x, y, { left = 0, top = 0 } = {}) {
  const { ui, dpr } = view;
  const [pixelX, pixelY, width, height] = rasterRect(r.x, r.y, r.w, r.h, ui);
  const toLayout = dpr / ui;
  // Chromium can deliver client coordinates at float32 precision. Compare the painted
  // edges and the pointer at that precision in the same viewport coordinate space.
  const clientX = Math.fround(left + x / toLayout), clientY = Math.fround(top + y / toLayout);
  return clientX >= Math.fround(left + pixelX / dpr) && clientX < Math.fround(left + (pixelX + width) / dpr)
    && clientY >= Math.fround(top + pixelY / dpr) && clientY < Math.fround(top + (pixelY + height) / dpr);
}

function sameRect(a, b) {
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
}

// A press handler may return a move function, or an object with move and up; both are kept as an object.
function normalizeDrag(r) {
  if (!r) return null;
  if (typeof r === 'function') return { move: r };
  return r;
}
