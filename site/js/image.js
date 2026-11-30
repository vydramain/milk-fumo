// A picture and its neighbors in the folder. Downloads are kept by path while the viewer is open.
import { formatSize } from './catalog.js';
import { uiFont, fitText } from './font.js';
import { C, style } from './theme.js';
import { keyBar, footBar, loadBar, wellFrame } from './widgets.js';
import { Downloads } from './download.js';
import { IMAGE_KEYS as K, T } from './texts.js';

const BAR = 14;

export class ImageState {
  #onChange;
  #downloads;
  #dir;
  #set;
  #index;
  #decoder = null;
  #decodeStatus = 'loading';
  #download = null;

  constructor(dir, set, index, onChange) {
    this.#onChange = onChange;
    this.#downloads = new Downloads(() => this.#changed());
    this.open(dir, set, index);
  }

  get entry() { return this.#set[this.#index]; }
  get index() { return this.#index; }
  get count() { return this.#set.length; }
  get address() { return this.#path(this.#index); }
  get size() { return this.#download.blob?.size ?? this.entry.size; }
  get image() { return this.status === 'ready' ? this.#decoder : null; }

  get status() {
    if (this.#download.state === 'errr') return 'error';
    return this.#decodeStatus;
  }

  get progress() {
    const state = this.status === 'ready' ? 'done' : this.status === 'error' ? 'errr' : 'load';
    return { state, share: this.#download.share };
  }

  #path(i) { return (this.#dir ? this.#dir + '/' : '') + this.#set[i].name; }

  open(dir, set, index) {
    this.#dir = dir;
    this.#set = set;
    this.#load(index);
  }

  step(delta) { this.#load(this.#index + delta); }

  // Prefetch the next picture, except at the end of the folder.
  #load(index) {
    this.#index = (index + this.#set.length) % this.#set.length;
    const d = this.#downloads.want(this.address);
    if (d !== this.#download) {
      this.#download = d;
      this.#decoder = null;
      this.#decodeStatus = 'loading';
    }
    if (this.#index + 1 < this.#set.length) this.#downloads.want(this.#path(this.#index + 1));
    this.#changed();
  }

  #changed() {
    const d = this.#download;
    const path = this.address;
    if (d?.state === 'done' && !this.#decoder && this.#downloads.peek(path) === d) {
      const img = this.#decoder = new Image();
      // Completion from a previous selection cannot replace the current state.
      const decoded = (status) => {
        if (status === 'error') this.#downloads.discard(path, d);
        if (img !== this.#decoder) return;
        this.#decodeStatus = status;
        this.#onChange();
      };
      img.addEventListener('load', () => decoded(img.naturalWidth && img.naturalHeight ? 'ready' : 'error'));
      img.addEventListener('error', () => decoded('error'));
      img.src = d.href;
    }
    this.#onChange();
  }

  dispose() {
    this.#decoder = null;
    this.#downloads.dispose();
  }
}

// Fit at natural size or smaller, keeping each visible dimension at least one pixel wide.
function fitImage(area, img) {
  const scale = Math.min(1, area.w / img.naturalWidth, area.h / img.naturalHeight);
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  return { x: area.x + Math.floor((area.w - w) / 2), y: area.y + Math.floor((area.h - h) / 2), w, h };
}

export class ImageView {
  constructor(ws, dir, set, index) {
    this.ws = ws;
    this.state = new ImageState(dir, set, index, () => this.ws.requestDraw());
  }

  get entry() { return this.state.entry; }
  get address() { return this.state.address; }
  open(dir, set, index) { this.state.open(dir, set, index); }
  step(delta) { this.state.step(delta); }

  // Keys of a focused picture: arrows go to the next and previous picture.
  key(e) {
    const k = e.code;
    if (k === 'ArrowRight') this.step(1);
    else if (k === 'ArrowLeft') this.step(-1);
    else return false;
    return true;
  }

  cells() {
    return [
      { ...K.prev, codes: ['ArrowLeft'], click: () => this.step(-1) },
      { ...K.next, codes: ['ArrowRight'], click: () => this.step(1) },
    ];
  }

  draw(p, r, hits) {
    const bar = { x: r.x, y: r.y + r.h - BAR, w: r.w, h: BAR };
    keyBar(p, hits, bar, this.cells(), this.ws.drawHeld);
    const footHeight = Math.max(BAR, style.load.height);
    const foot = { x: r.x, y: bar.y - 4 - footHeight, w: r.w, h: footHeight };
    this.#drawContent(p, { ...r, h: Math.max(0, foot.y - 4 - r.y) });

    const { entry, size, image, index, count, progress } = this.state;
    const type = entry.name.includes('.') ? entry.name.split('.').pop().toUpperCase() : '';
    const line = [entry.name, type, image ? `${image.naturalWidth}x${image.naturalHeight}` : '',
      size ? formatSize(size) : '', `${index + 1} of ${count}`].filter(Boolean).join(' | ');
    footBar(p, foot, line, progress, false);
  }

  drawPocket(p, r) {
    this.#drawContent(p, r, true);
  }

  #drawContent(p, r, inlineProgress = false) {
    const area = wellFrame(p, r, C.cb, style.imageWellBorder);
    if (area.w < 1 || area.h < 1) return;
    const im = this.state;
    const img = im.image;
    if (img) {
      const { x, y, w, h } = fitImage(area, img);
      p.image(img, x, y, w, h);
    } else if (im.status === 'error') {
      const font = uiFont();
      p.clip(area);
      p.text(font, area.x + 6, area.y + 6, fitText(font, T.loadError + im.entry.name, area.w - 12), C.red);
      p.unclip();
    } else if (inlineProgress) {
      p.clip(area);
      loadBar(p, area.x + 6, area.y + 6, im.progress);
      p.unclip();
    }
  }

  dispose() { this.state.dispose(); }
}
