// pmc, the file panel: two panels in one tile, with the keys and the look of the early Midnight Commander.
// The panels only read: there is no copy, move or delete. F3 turns the other panel into a quick view of the cursor.
import { START_DIR } from './config.js';
import { FIELD_TEXT_INSET, PANE_MIN } from './metrics.js';
import { centeredY, splitRight } from './layout.js';
import { C, style, catalogMarkerInk } from './theme.js';
import { uiFont, textWidth, fitText } from './font.js';
import { FolderState, KIND, kindOf, known, setOf, formatSize, formatBytes, isApp } from './catalog.js';
import { Player } from './media.js';
import { ImageView } from './image.js';
import { NoteBody } from './note.js';
import { T, PMC_KEYS } from './texts.js';
import { box, button, scrollbar, panelFrame, wellFrame, keyBar, statusContents, NO_KEYS } from './widgets.js';

const COL_SIZE = 56;
const COL_DATE = 70;
const DOUBLE_MS = 400;
// The kinds with a viewer that Enter can open a file in.
const VIEWED = ['audio', 'video', 'image', 'note'];
// What a key-bar cell does and which keys sink it; the labels are in texts.js. Esc has no cell: it still clears the
// search and closes the quick view (key), but the bar keeps the room for the keys that need telling.
const MC_KEYS = [
  { action: 'enter', codes: ['Enter'] },
  { action: 'quick', codes: ['F3'] },
  { action: 'tab', codes: ['Tab'] },
  { action: 'up', codes: ['Ctrl+PageUp'] },
  { action: null, codes: [] },
];

function newPanel(dir) {
  return Object.assign(new FolderState(dir), { cursor: 0, top: 0, vis: null, search: '', selectedFolder: null });
}

function visibleTop(top, cursor, count, view) {
  const first = Math.max(cursor - view + 1, Math.min(top, cursor));
  return Math.max(0, Math.min(first, count - view));
}

export class PmcPane {
  // Both panels start in `dir`, the cursor on `cursorName` once the listing arrives (a link's file, or none).
  constructor(ws, dir = START_DIR, cursorName) {
    this.ws = ws;
    this.id = null;
    this.act = 0;
    this.panels = [newPanel(dir), newPanel(dir)];
    // The quick view (F3) is shown on panel quickIdx. It changes only by F3 or Enter, never by the cursor.
    this.quick = null; // { kind, path, view }
    this.quickIdx = 1;
    this.panels.forEach((_, i) => this.reload(i, dir, cursorName));
    this.lastClick = { panel: -1, row: -1, at: 0 };
  }

  get minimum() { return PANE_MIN.pmc; }

  // The content path the address shows while this tile is focused: the active panel's folder.
  get address() { return this.panels[this.act].dir; }

  items(panel) { return panel.rows(); }

  cursorItem(idx) {
    const panel = this.panels[idx];
    return this.items(panel)[panel.cursor];
  }

  setCursor(idx, cursor) {
    const panel = this.panels[idx];
    const rows = this.items(panel);
    const next = Math.max(0, Math.min(rows.length - 1, cursor));
    if (panel.vis !== null) {
      const top = visibleTop(panel.top, panel.cursor, rows.length, panel.vis);
      panel.top = visibleTop(top, next, rows.length, panel.vis);
    }
    panel.cursor = next;
    const item = rows[panel.cursor];
    if (!item || kindOf(item) !== 'folder') {
      panel.selectedFolder = null;
      return;
    }
    const path = this.pathOf(idx, item);
    if (panel.selectedFolder?.dir === path) return;
    const folder = panel.selectedFolder = new FolderState();
    folder.open(path).then(() => {
      if (panel.selectedFolder === folder) this.ws.requestDraw();
    });
  }

  // Puts the cursor on a named row once the current listing arrives.
  async reload(idx, dir = this.panels[idx].dir, cursorName) {
    const panel = this.panels[idx];
    panel.selectedFolder = null;
    if (!await panel.open(dir)) return false;
    const cursor = cursorName === undefined ? panel.cursor : this.items(panel).findIndex((e) => e.name === cursorName);
    this.setCursor(idx, cursor);
    this.ws.requestDraw();
    return true;
  }

  changeDir(idx, dir, cursorName) {
    const panel = this.panels[idx];
    panel.cursor = 0;
    panel.top = 0;
    panel.search = '';
    this.reload(idx, dir, cursorName);
  }

  // Up one level: the cursor stands on the folder that was just left, as in MC.
  up(idx) {
    const panel = this.panels[idx];
    if (!panel.dir) return;
    const parts = panel.dir.split('/');
    const left = parts.pop();
    this.changeDir(idx, parts.join('/'), left);
  }

  move(idx, d) {
    const panel = this.panels[idx];
    panel.search = '';
    this.setCursor(idx, panel.cursor + d);
    this.ws.requestDraw();
  }

  // Enter: a folder is entered, an app is launched; a file of the quick view's kind opens in the quick view, any other
  // file in the tile of its type.
  enter(idx) {
    const panel = this.panels[idx];
    const item = this.cursorItem(idx);
    if (!item) return;
    if (item.up) { this.up(idx); return; }
    if (kindOf(item) === 'app') { this.ws.openApp(this, panel.dir, item.name); return; }
    if (item.dir) { this.changeDir(idx, (panel.dir ? panel.dir + '/' : '') + item.name); return; }
    if (this.quick && VIEWED.includes(kindOf(item)) && this.quick.kind === kindOf(item)) { this.showQuick(idx, item); return; }
    this.ws.openFile(this, panel.dir, item);
  }

  // A letter moves the cursor to the first name that starts with the letters typed so far.
  search(idx, ch) {
    const panel = this.panels[idx];
    const q = (panel.search + ch).toLowerCase();
    const i = this.items(panel).findIndex((e) => !e.up && e.name.toLowerCase().startsWith(q));
    if (i >= 0) { panel.search = q; this.setCursor(idx, i); }
  }

  // F3: closes the quick view when the focus is on it or the cursor is on the file it shows; otherwise shows the
  // cursor's item in it. Up-dir rows are ignored.
  f3() {
    const item = this.cursorItem(this.act);
    if (this.quick && (this.act === this.quickIdx || (item && this.quick.path === this.pathOf(this.act, item)))) this.closeQuick();
    else if (item && !item.up && this.panels[this.act].entries) this.showQuick(this.act, item);
    this.ws.requestDraw();
  }

  pathOf(idx, item) {
    const dir = this.panels[idx].dir;
    return (dir ? dir + '/' : '') + item.name;
  }

  // Shows `item` of panel `idx` in the quick view: the same viewer opens it when the kind is the same, else the viewer
  // is replaced. The view goes to the other panel.
  showQuick(idx, item) {
    const source = this.panels[idx];
    const kind = item.dir ? 'folder' : kindOf(item);
    const path = this.pathOf(idx, item);
    const q = this.quick;
    if (q && q.kind === kind && q.view && q.view.open) {
      const set = setOf(source.entries, kind);
      q.view.open(source.dir, set, Math.max(0, set.indexOf(item)));
      q.path = path;
      return;
    }
    if (q && q.view && q.view.dispose) q.view.dispose();
    if (!q) this.quickIdx = 1 - idx;
    this.quick = { kind, path, view: this.makeView(item, source) };
  }

  closeQuick() {
    if (this.quick && this.quick.view && this.quick.view.dispose) this.quick.view.dispose();
    this.quick = null;
    if (this.act === this.quickIdx) this.act = 1 - this.quickIdx;
  }

  // The panel that lists files, and the one that shows the quick view when it is on.
  get listIdx() { return 1 - this.quickIdx; }

  switchPanel() {
    this.panels[this.act].search = '';
    this.act = 1 - this.act;
  }

  // Keys. When the active panel shows a quick view, its player, picture or note takes the keys first.
  key(e) {
    const k = e.code;
    const onView = this.quick && this.act === this.quickIdx;
    if (onView && this.quick.view && this.quick.view.key && this.quick.view.key(e)) return true;
    if (e.ctrlKey && k === 'PageUp' && !onView) this.up(this.act);
    else if (e.ctrlKey || e.altKey || e.metaKey) return false;
    else if (k === 'Tab') this.switchPanel();
    else if (k === 'F3') this.f3();
    else if (k === 'Escape') {
      const panel = this.panels[this.act];
      if (panel.search) panel.search = '';
      else if (this.quick) this.closeQuick();
      else return false;
    } else if (onView) return false;
    else {
      const panel = this.panels[this.act];
      if (k === 'Backspace') panel.search = panel.search.slice(0, -1);
      else if (k === 'ArrowUp') this.move(this.act, -1);
      else if (k === 'ArrowDown') this.move(this.act, 1);
      else if (k === 'PageUp') this.move(this.act, -((panel.vis ?? 1) - 1));
      else if (k === 'PageDown') this.move(this.act, (panel.vis ?? 1) - 1);
      else if (k === 'Home') { panel.search = ''; this.setCursor(this.act, 0); }
      else if (k === 'End') { panel.search = ''; this.setCursor(this.act, this.items(panel).length - 1); }
      else if (k === 'Enter') this.enter(this.act);
      else if (e.key.length === 1 && e.key !== ' ') this.search(this.act, e.key);
      else return false;
    }
    this.ws.requestDraw();
    return true;
  }

  quickView() {
    return this.quick ? this.quick.view : null;
  }

  makeView(item, source) {
    const kind = kindOf(item);
    const path = (source.dir ? source.dir + '/' : '') + item.name;
    if (kind === 'audio' || kind === 'video') {
      const set = setOf(source.entries, kind);
      return new Player(this.ws, kind, source.dir, set, Math.max(0, set.indexOf(item)));
    }
    if (kind === 'image') {
      const set = setOf(source.entries, 'image');
      return new ImageView(this.ws, source.dir, set, Math.max(0, set.indexOf(item)));
    }
    if (kind === 'note') return new NoteBody(this.ws, path);
    if (kind === 'folder' || kind === 'app') return new FolderInfo(this.ws, path, item);
    return new Message();
  }

  // The layout: the panel frame; the toolbar; two panels, each a sunken well with
  // the path, the header and the rows, a scroll bar, and a status line under it; the key bar.
  draw(p, r, hits, focused) {
    const inner = panelFrame(p, r);
    const bar = { x: inner.x, y: inner.y, w: inner.w, h: 16 };
    this.toolbar(p, hits, bar);
    const keys = { x: inner.x, y: inner.y + inner.h - 14, w: inner.w, h: 14 };
    const top = bar.y + bar.h + 4;
    const area = { x: inner.x, y: top, w: inner.w, h: keys.y - 4 - top };
    const half = Math.floor((area.w - 4) / 2);
    const rects = [
      { x: area.x, y: area.y, w: half, h: area.h },
      { x: area.x + half + 4, y: area.y, w: area.w - half - 4, h: area.h },
    ];
    // The tile's held keys sink the quick view's bar while its panel is active, pmc's own bar otherwise.
    const held = this.ws.drawHeld;
    const onView = this.quick && this.act === this.quickIdx;
    this.ws.drawHeld = onView ? held : NO_KEYS;
    rects.forEach((rect, i) => this.panel(p, hits, i, rect, focused));
    this.ws.drawHeld = held;
    this.keyBar(p, hits, keys, onView ? NO_KEYS : held);
  }

  toolbar(p, hits, bar) {
    const panel = this.panels[this.act];
    const font = uiFont();
    const quick = !!this.quick;
    const view = { x: bar.x + bar.w - 36, y: bar.y + 1, w: 36, h: 14 };
    const field = { x: bar.x, y: bar.y + 1, w: view.x - bar.x - 4, h: 14 };
    box(p, field, false, C.inset, 2);
    const path = '/' + panel.dir + (panel.dir ? '/' : '');
    p.text(font, field.x + 4, field.y + style.fieldTextTop, fitText(font, path, field.w - 8), C.bright);
    if (style.catalog.viewButton === 'standard') {
      button(p, hits, view, 'View', { pressed: quick, click: () => this.f3() });
    } else {
      box(p, view, !quick, quick ? C.inset : C.btn, 2);
      p.text(font, view.x + 6, view.y + 3, 'View', quick ? C.bright : C.text);
      hits.add(view, { click: () => this.f3(), accessible: { id: 'View', label: 'View', pressed: quick } });
    }
  }

  panel(p, hits, idx, r, focused) {
    const panel = this.panels[idx];
    const font = uiFont();
    const active = idx === this.act;
    const quick = !!this.quick && idx === this.quickIdx;
    const { height: rowH, top: rowTop } = font.lines.listRow;
    const { height: headH, top: headTop } = font.lines.listHeader;
    const statH = font.lines.catalogStatus.height;
    const stat = { x: r.x, y: r.y + r.h - statH, w: r.w, h: statH };
    const well = wellFrame(p, { x: r.x, y: r.y, w: r.w, h: r.h - statH - 2 });
    const sb = { x: well.x + well.w - 14, y: well.y, w: 14, h: well.h };
    const col = { x: well.x, y: well.y, w: well.w - 14, h: well.h };
    const pathBar = { x: col.x, y: col.y, w: col.w, h: headH };
    p.fill(pathBar.x, pathBar.y, pathBar.w, pathBar.h, active ? C.sel : C.win);
    p.fill(pathBar.x, pathBar.y + headH - 1, pathBar.w, 1, C.lo);
    const label = quick ? 'View: ' + this.quick.path.split('/').pop() : '/' + panel.dir + (panel.dir ? '/' : '');
    const shown = fitText(font, label, pathBar.w - 8);
    p.text(font, pathBar.x + Math.floor((pathBar.w - textWidth(font, shown)) / 2), pathBar.y + headTop,
      shown, active ? style.catalog.selectionInk : C.text);
    hits.add(pathBar, {
      click: () => this.activate(idx),
      accessible: { id: 'panel:' + idx, label: 'Panel ' + (idx + 1) + ' ' + label, current: active },
    });
    const body = { x: col.x, y: col.y + 2 * headH, w: col.w, h: col.h - 2 * headH };

    if (quick) {
      p.fill(body.x, body.y, body.w, body.h, C.inset);
      const view = this.quickView();
      if (view) view.draw(p, body, hits, focused);
      else p.text(font, body.x + 4, body.y + 4, T.noViewer, C.cov);
      this.statLine(p, stat, T.quickFooter, '', panel);
      return;
    }

    const items = this.items(panel);
    const n = items.length;
    const nameW = col.w - COL_SIZE - COL_DATE;
    // Retain the viewport size for Page Up and Page Down. The saved scroll position changes on input.
    const vis = panel.vis = Math.max(1, Math.floor(body.h / rowH));
    const top = visibleTop(panel.top, panel.cursor, n, vis);

    // The header: the three column names, with the lines between them.
    p.fill(col.x, col.y + headH, col.w, headH, C.win);
    p.fill(col.x, body.y - 1, col.w, 1, C.lo);
    const hy = col.y + headH + headTop;
    p.text(font, col.x + 4, hy, 'Name', C.bright);
    p.text(font, col.x + nameW + 4, hy, 'Size', C.bright);
    p.text(font, col.x + nameW + COL_SIZE + 4, hy, 'Modified', C.bright);
    p.fill(col.x + nameW, col.y + headH, 1, headH, C.lo);
    p.fill(col.x + nameW + COL_SIZE, col.y + headH, 1, headH, C.lo);

    p.fill(body.x, body.y, body.w, body.h, C.inset);
    // The list's own hit is added before its rows, so a row's click lies on top of it.
    hits.add(body, {
      wheel: (dy) => { this.activate(idx); this.move(idx, dy > 0 ? 3 : -3); },
      click: () => this.activate(idx),
    });
    p.clip(body);
    for (let i = top; i < Math.min(n, top + vis); i++) {
      const row = { x: body.x, y: body.y + (i - top) * rowH, w: body.w, h: rowH };
      this.row(p, hits, idx, items[i], i, row, nameW, focused && active, active);
    }
    p.unclip();
    p.fill(body.x + nameW, body.y, 1, body.h, C.lo);
    p.fill(body.x + nameW + COL_SIZE, body.y, 1, body.h, C.lo);
    // The error stands in the row after the items, under "..".
    if (panel.error) p.text(font, body.x + 4, body.y + (n - top) * rowH + rowTop, T.folderError, C.red);
    scrollbar(p, hits, sb, {
      top, view: vis, total: n,
      onTop: (t) => {
        panel.top = visibleTop(t, panel.cursor, this.items(panel).length, panel.vis);
        this.ws.requestDraw();
      },
    });

    const cur = items[panel.cursor];
    const total = (panel.entries || []).reduce((sum, e) => sum + (e.dir ? 0 : e.size), 0);
    const info = panel.search ? `Search: ${panel.search}_` : cur ? `${this.describe(cur, panel)} | total ${formatSize(total)}` : '';
    this.statLine(p, stat, info, cur && !cur.up ? cur.date : '', panel);
  }

  // One row: the kind code and name, the size right-aligned in its column, and the date.
  // The active panel shows its cursor, using the selection color when the tile has focus.
  row(p, hits, idx, item, i, r, nameW, focused, active) {
    const font = uiFont();
    const y = r.y + font.lines.listRow.top;
    const cursor = i === this.panels[idx].cursor;
    const selected = cursor && focused;
    const ink = selected ? style.catalog.selectionInk : cursor && active ? style.catalog.idleCursorInk : null;
    if (cursor && active) p.fill(r.x, r.y, r.w, r.h, focused ? C.sel : style.catalog.idleCursor);
    const kind = kindOf(item);
    const dim = cursor && !active;
    const name = item.dir && !item.up && kind !== 'app' ? item.name + '/' : item.name;
    const size = item.up ? 'UP--DIR' : item.dir ? (kind === 'app' ? 'APP-DIR' : 'SUB-DIR') : formatSize(item.size);
    p.text(font, r.x + 4, y, KIND[kind].code, catalogMarkerInk(kind, ink, selected));
    p.text(font, r.x + 22, y, fitText(font, name, nameW - 26), ink || (dim ? C.dim : item.dir ? C.bright : C.text));
    p.text(font, r.x + nameW + COL_SIZE - 4 - textWidth(font, size), y, size, ink || (item.dir ? C.dim : C.text));
    const date = item.date || '';
    p.text(font, r.x + nameW + COL_SIZE + 4, y, style.catalog.trimColumn ? fitText(font, date, COL_DATE - 8) : date, ink || C.dim);
    hits.add(r, {
      click: () => this.click(idx, i),
      accessible: {
        id: 'row:' + idx + ':' + this.panels[idx].dir + '/' + item.name,
        label: item.up ? 'Parent folder' : name,
        current: cursor,
        fallback: 'panel:' + idx,
        activate: () => { this.selectRow(idx, i); this.enter(idx); },
      },
    });
  }

  selectRow(idx, i) {
    this.activate(idx);
    this.setCursor(idx, i);
    this.panels[idx].search = '';
  }

  click(idx, i) {
    const now = Date.now();
    const last = this.lastClick;
    this.selectRow(idx, i);
    if (last.panel === idx && last.row === i && now - last.at < DOUBLE_MS) {
      this.lastClick = { panel: -1, row: -1, at: 0 };
      this.enter(idx);
    } else {
      this.lastClick = { panel: idx, row: i, at: now };
    }
    this.ws.requestDraw();
  }

  activate(idx) {
    if (this.act !== idx) this.switchPanel();
    this.ws.requestDraw();
  }

  // The status text of an entry: a folder's number of items or a file's size in bytes.
  describe(item, panel) {
    if (item.up) return T.pmcUpDir;
    if (item.dir) {
      if (kindOf(item) === 'app') return `${item.name}/ | app`;
      const path = (panel.dir ? panel.dir + '/' : '') + item.name;
      const folder = panel.selectedFolder?.dir === path ? panel.selectedFolder : null;
      if (folder?.error) return `${item.name}/ | -`;
      const entries = folder?.entries ?? known(path);
      if (!entries) return `${item.name}/ | ...`;
      return `${item.name}/ | ${entries.length} ${entries.length === 1 ? 'item' : 'items'}`;
    }
    return `${item.name} | ${formatBytes(item.size)} bytes`;
  }

  // The status line under a panel: what the cursor is on and the load bar at the end of that box, and the date in a
  // sunken box on the right.
  statLine(p, r, text, date, load) {
    const font = uiFont();
    const [status, modified] = splitRight(r, textWidth(font, date) + 2 * FIELD_TEXT_INSET);
    const { statusFill, statusBorder, statusInk } = style.catalog;
    if (status.w > 0) {
      if (statusFill) box(p, status, false, statusFill, statusBorder);
      else p.bevel(status, statusBorder, false);
      statusContents(p, status, text, load);
    }
    if (statusFill) box(p, modified, false, statusFill, statusBorder);
    else p.bevel(modified, statusBorder, false);
    const label = fitText(font, date, modified.w - 2 * FIELD_TEXT_INSET);
    p.text(font, modified.x + FIELD_TEXT_INSET, centeredY(modified, font.rows), label, statusInk);
  }

  // The key bar. Letters only says how the search works; its click makes the panel active, like its keys would.
  keyBar(p, hits, r, held) {
    const cells = MC_KEYS.map((k, i) => ({
      ...PMC_KEYS[i], codes: k.codes,
      pressed: k.action === 'quick' ? !!this.quick : undefined,
      click: () => (k.action ? this.mcKey(k.action) : this.activate(this.listIdx)),
    }));
    keyBar(p, hits, r, cells, held);
  }

  mcKey(action) {
    if (action === 'enter') this.enter(this.act);
    else if (action === 'quick') this.f3();
    else if (action === 'tab') this.switchPanel();
    else if (action === 'up') this.up(this.act);
    this.ws.requestDraw();
  }

  dispose() {
    if (this.quick && this.quick.view && this.quick.view.dispose) this.quick.view.dispose();
  }
}

// The info of a folder in the quick view: its path, its number of items and its date.
class FolderInfo {
  constructor(ws, path, item) {
    this.folder = new FolderState(path);
    this.item = item;
    this.folder.open(path).then(() => ws.requestDraw());
  }

  draw(p, r) {
    p.fill(r.x, r.y, r.w, r.h, C.win);
    const { dir, entries, error } = this.folder;
    const rows = [
      ['Path', '/' + dir + (isApp(this.item.name) ? '' : '/')],
      ['Type', 'folder'],
      ['Items', error ? '-' : entries === null ? '...' : String(entries.length)],
      ['Modified', this.item.date],
    ];
    const font = uiFont();
    const lineH = font.lines.listRow.height;
    rows.forEach(([k, v], i) => {
      const y = r.y + 8 + i * lineH;
      p.text(font, r.x + 8, y, k, C.dim);
      p.text(font, r.x + 70, y, style.trimWellText ? fitText(font, v || '', r.w - 78) : v, C.bright);
    });
  }

  dispose() {}
}

// A quick view that is only a message: a file that has no viewer.
class Message {
  draw(p, r) {
    p.fill(r.x, r.y, r.w, r.h, C.cb);
    p.text(uiFont(), r.x + 8, r.y + 8, T.noViewer, C.ct);
  }

  dispose() {}
}
