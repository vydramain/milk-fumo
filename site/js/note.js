// A Markdown note and its scroll position, shared by the tile, quick view and Pocket.
import { parse, layout } from './markdown.js';
import { urlOf, formatSize } from './catalog.js';
import { uiFont, fitText } from './font.js';
import { C, style } from './theme.js';
import { bitmap, scrollbar, footBar, keyBar, loadBar, wellFrame } from './widgets.js';
import { Download } from './download.js';
import { NOTE_KEYS as K, POCKET_ACTIONS, T } from './texts.js';

const STEP = 12;
const PAD_X = 10, PAD_Y = 8;
const BAR_H = 14;

export class NoteState {
  #download;
  #onChange;
  #top = 0;
  #parseFailed = false;
  #disposed = false;

  constructor(path, onChange) {
    this.address = path;
    this.blocks = null;
    this.#onChange = onChange;
    this.#download = new Download(urlOf(path), () => this.#changed());
  }

  get status() {
    if (this.#parseFailed || this.#download.state === 'errr') return 'error';
    return this.blocks ? 'ready' : 'loading';
  }

  get size() { return this.#download.blob?.size ?? this.#download.total; }

  get progress() {
    const state = this.status === 'ready' ? 'done' : this.status === 'error' ? 'errr' : 'load';
    return { state, share: this.#download.share };
  }

  async #changed() {
    const d = this.#download;
    if (!d) return;
    if (d.state === 'done') {
      try {
        const text = await d.blob.text();
        if (this.#disposed) return;
        this.blocks = parse(text);
      } catch {
        if (this.#disposed) return;
        this.#parseFailed = true;
      }
    }
    this.#onChange();
  }

  // Project the saved scroll position onto the current viewport. A resize leaves the saved position intact.
  top(max) { return Math.min(this.#top, max); }

  scrollTo(top, max) {
    this.#top = Math.max(0, Math.min(top, max));
    this.#onChange();
  }

  scrollBy(dy, max) {
    if (max > 0) this.scrollTo(this.top(max) + dy, max);
  }

  dispose() {
    this.#disposed = true;
    this.#download.abort();
  }
}

export class NoteBody {
  constructor(ws, path) {
    this.ws = ws;
    this.state = new NoteState(path, () => this.ws.requestDraw());
    this.page = 0;
    this.maxTop = null;
  }

  // The content path the address shows while this tile is focused.
  get address() { return this.state.address; }

  // The key bar: a click presses the key. A note has no pages, so Page Up and Page Down have no cell; they still scroll.
  cells() {
    const press = (code) => () => this.key({ code });
    return [
      { ...K.scroll, codes: ['ArrowUp', 'ArrowDown'], click: press('ArrowDown') },
      { ...K.edge, codes: ['Home', 'End'], click: press('End') },
    ];
  }

  // Keys of a focused note: arrows, Page Up and Page Down, Home and End scroll it.
  key(e) {
    const k = e.code;
    const n = this.state, max = this.maxTop ?? 0;
    if (k === 'ArrowDown') n.scrollBy(STEP, max);
    else if (k === 'ArrowUp') n.scrollBy(-STEP, max);
    else if (k === 'PageDown') n.scrollBy(this.page, max);
    else if (k === 'PageUp') n.scrollBy(-this.page, max);
    else if (k === 'Home') n.scrollTo(0, max);
    else if (k === 'End') n.scrollTo(Infinity, this.maxTop ?? Infinity);
    else return false;
    return true;
  }

  wheel(dy) {
    this.state.scrollBy((dy > 0 ? 3 : -3) * STEP, this.maxTop);
  }

  // The note is a sunken well with the text inside it, padded 8 px by 10 px.
  draw(p, r, hits) {
    const bar = { x: r.x, y: r.y + r.h - BAR_H, w: r.w, h: BAR_H };
    keyBar(p, hits, bar, this.cells(), this.ws.drawHeld);
    const footHeight = Math.max(BAR_H, style.load.height);
    const foot = { x: r.x, y: bar.y - 4 - footHeight, w: r.w, h: footHeight };
    const { size, progress } = this.state;
    const name = this.address.split('/').pop();
    footBar(p, foot, [name, T.noteType, size ? formatSize(size) : ''].filter(Boolean).join(' | '), progress, false);
    this.page = 0;
    this.maxTop = null;
    this.#drawContent(p, { ...r, h: Math.max(0, foot.y - 4 - r.y) }, hits);
  }

  drawPocket(p, r, hits) {
    this.#drawContent(p, r, hits, true);
  }

  #drawContent(p, r, hits, pocket = false) {
    const well = wellFrame(p, r);
    const px = pocket ? 6 : PAD_X, py = pocket ? 6 : PAD_Y;
    const view = { x: well.x + px, y: well.y + py, w: well.w - 2 * px, h: well.h - 2 * py };
    const n = this.state;
    if (view.w <= 0 || view.h <= 0) return;
    if (n.status === 'error') {
      const font = uiFont();
      p.clip(view);
      p.text(font, view.x, view.y, fitText(font, T.loadError + n.address, view.w), C.red);
      p.unclip();
      return;
    }
    if (n.status === 'loading') {
      if (pocket) {
        p.clip(view);
        loadBar(p, view.x, view.y, n.progress);
        p.unclip();
      }
      return;
    }
    const progressOf = (a) => this.ws.progressOf(a);
    let lay = layout(n.blocks, view.w, progressOf, pocket ? POCKET_ACTIONS : undefined);
    const scroll = !pocket && lay.height > view.h && view.w > 14;
    if (scroll) {
      view.w -= 14;
      lay = layout(n.blocks, view.w, progressOf);
    }
    const max = Math.max(0, lay.height - view.h);
    const top = n.top(max);

    if (pocket) hits.add(view, { scroll: (dy) => n.scrollBy(-dy, max) });
    else {
      this.page = Math.max(0, view.h - STEP);
      this.maxTop = max;
      hits.add(view, { wheel: (dy) => this.wheel(dy) });
    }
    p.clip(view);
    for (const op of lay.ops) this.#drawOp(p, op, view, top);
    p.unclip();
    const visibleLinks = new Set();
    for (const h of lay.hits) {
      const y = view.y + h.y - top;
      if (y < view.y || y + h.h > view.y + view.h) continue;
      const w = Math.min(h.w, view.w - h.x);
      if (w <= 0) continue;
      const accessible = visibleLinks.has(h.linkId) ? undefined : { id: 'link:' + h.linkId, href: h.href, label: h.label };
      hits.add({ x: view.x + h.x, y, w, h: h.h }, {
        click: () => window.open(h.href, '_blank', 'noopener,noreferrer'),
        accessible,
      });
      visibleLinks.add(h.linkId);
    }
    if (scroll) {
      scrollbar(p, hits, well, {
        top, view: view.h, total: lay.height,
        onTop: (t) => n.scrollTo(t, max),
      });
    }
  }

  #drawOp(p, op, view, top) {
    const y = view.y + op.y - top;
    const x = view.x + op.x;
    const height = op.op === 'text' ? op.font.rows * op.scale : op.h || 16;
    // Accents and descenders can extend past the proportional font's nominal rows.
    const overhang = (op.font?.lineTop ?? 0) * (op.scale ?? 1);
    if (y + height + overhang < view.y || y - overhang > view.y + view.h) return;
    if (op.op === 'text') p.text(op.font, x, y, op.s, op.color, op.scale, op.bold, op.italic);
    else if (op.op === 'rect') p.fill(x, y, op.w, op.h, op.color);
    else if (op.op === 'bevel') p.bevel({ x, y, w: op.w, h: op.h }, op.width, op.raised);
    else if (op.op === 'dither') p.dither({ x, y, w: op.w, h: op.h }, op.a, op.b);
    else if (op.op === 'icon') bitmap(p, x, y, op.rows, 5, op.color);
  }

  dispose() { this.state.dispose(); }
}
