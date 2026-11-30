// A web app: a folder whose name ends in .exe and that holds index.html. It runs in an iframe that lies over
// the canvas, in the rectangle of its tile. The iframe is created once; a rearranged tile only moves or hides
// its wrapper, and the wrapper never moves in the page, so the app keeps its state.
// The app talks to the site by postMessage: APP_READY and ERROR, from its own address only. An app that
// sends nothing is running once its page has loaded.
import { PANE_MIN } from './metrics.js';
import { C, style } from './theme.js';
import { uiFont, fitText } from './font.js';
import { urlOf } from './catalog.js';
import { APP_KEYS as K, T } from './texts.js';
import { placeOverlay } from './view.js';
import { keyBar, footBar, wellFrame } from './widgets.js';
import { Download } from './download.js';

const BAR = 14, STATUS = 14;
const MESSAGES = new Set(['APP_READY', 'ERROR']);

// Reads a message from an app. Anything else is ignored; text is cut to a sane length.
export function parseMessage(data) {
  if (!data || typeof data !== 'object' || !MESSAGES.has(data.type)) return null;
  if (data.type === 'APP_READY') return { type: data.type };
  const text = typeof data.text === 'string' ? data.text.slice(0, 200) : '';
  return { type: data.type, text };
}

export class AppSession {
  #name;
  #path;
  #url;
  #onChange;
  #onClose;
  #wrap;
  #frame;
  #download;
  #status = 'loading';
  #error = '';
  #lifetime = new AbortController();
  #keys;

  constructor(dir, name, onChange, onClose) {
    this.#name = name;
    this.#path = (dir ? dir + '/' : '') + name;
    this.#url = urlOf(this.#path + '/index.html');
    this.#onChange = onChange;
    this.#onClose = onClose;
    this.#wrap = document.createElement('div');
    this.#wrap.style.cssText = 'position:absolute;overflow:hidden;display:none;';
    this.#frame = document.createElement('iframe');
    this.#frame.title = name;
    this.#frame.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;border:0;';
    this.#frame.allowFullscreen = true;
    this.#frame.addEventListener('load', () => this.#loadedFrame(), { signal: this.#lifetime.signal });
    this.#wrap.appendChild(this.#frame);
    document.body.appendChild(this.#wrap);
    this.#fetch();
  }

  // The view moves the wrapper while the session keeps the iframe mounted.
  get overlay() { return this.#wrap; }
  get name() { return this.#name; }
  get address() { return this.#path; }

  ownsFrame(frame) { return frame === this.#frame; }

  snapshot() {
    const { state, share } = this.#download;
    return { status: this.#status, error: this.#error, load: { state, share } };
  }

  #fetch() {
    this.#download = new Download(this.#url, () => this.#loadedDownload());
  }

  // When index.html is whole, the frame loads it from the cache.
  #loadedDownload() {
    if (this.#download.state === 'done' && !this.#frame.getAttribute('src')) this.#frame.src = this.#url;
    else if (this.#download.state === 'errr') { this.#status = 'error'; this.#error = T.appNoIndex; }
    this.#onChange();
  }

  message(event) {
    if (this.#lifetime.signal.aborted || event.source !== this.#frame.contentWindow) return;
    const msg = parseMessage(event.data);
    if (!msg) return;
    if (msg.type === 'APP_READY') this.#status = 'ready';
    else if (msg.type === 'ERROR') { this.#status = 'error'; this.#error = msg.text; }
    this.#onChange();
  }

  #loadedFrame() {
    if (!this.#frame.getAttribute('src')) return; // the initial blank page
    this.#keys?.abort();
    this.#keys = new AbortController();
    try {
      const win = this.#frame.contentWindow;
      const options = { capture: true, signal: this.#keys.signal };
      win.addEventListener('keydown', (e) => this.#shortcut(e), options);
      win.addEventListener('keyup', (e) => this.#shortcut(e, false), options);
      if (this.#status === 'loading') this.#status = 'ready';
    } catch {
      this.#status = 'error';
      this.#error = T.loadError + this.#path;
    }
    this.#onChange();
  }

  // The iframe receives ordinary keys. Shell shortcuts are consumed on both press and release.
  #shortcut(e, pressed = true) {
    if (!e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || !['KeyQ', 'Digit0', 'KeyF'].includes(e.code)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!pressed || e.repeat) return;
    if (e.code === 'KeyQ') this.close();
    else if (e.code === 'Digit0') this.restart();
    else this.fullscreen();
  }

  close() { this.#onClose?.(); }

  // The browser's fullscreen for the iframe. A second request leaves it.
  fullscreen() {
    const done = document.fullscreenElement === this.#frame ? document.exitFullscreen() : this.#frame.requestFullscreen();
    done?.catch(() => { });
  }

  restart() {
    if (this.#lifetime.signal.aborted) return;
    this.#status = 'loading';
    this.#error = '';
    if (this.#download.state === 'done') this.#frame.src = this.#url;
    else { this.#download.abort(); this.#fetch(); }
    this.#onChange();
  }

  dispose() {
    this.#lifetime.abort();
    this.#keys?.abort();
    this.#download.abort();
    this.#wrap.remove();
  }
}

export class AppPane {
  #session;

  constructor(ws, dir, name) {
    this.ws = ws;
    this.#session = new AppSession(dir, name, () => ws.requestDraw(), () => ws.closeApp(this));
  }

  get minimum() { return PANE_MIN.app; }
  get wrap() { return this.#session.overlay; }
  get name() { return this.#session.name; }
  get address() { return this.#session.address; }
  get status() { return this.#session.snapshot().status; }
  get error() { return this.#session.snapshot().error; }
  get fullscreenActive() { return this.ownsFrame(document.fullscreenElement); }

  ownsFrame(frame) { return this.#session.ownsFrame(frame); }
  message(event) { this.#session.message(event); }
  fullscreen() { this.#session.fullscreen(); }
  restart() { this.#session.restart(); }
  dispose() { this.#session.dispose(); }

  // Puts the wrapper over the well, snapped to its Canvas edges. The iframe fills the wrapper.
  place(well) {
    if (!well) { this.hide(); return; }
    const st = this.wrap.style;
    st.display = 'block';
    placeOverlay(st, well);
  }

  hide() {
    this.wrap.style.display = 'none';
  }

  cells() {
    return [
      { ...K.close, codes: ['KeyQ'], click: () => this.#session.close() },
      { ...K.restart, codes: ['Digit0'], click: () => this.restart() },
      { ...K.full, pressed: this.fullscreenActive, codes: ['KeyF'], click: () => this.fullscreen() },
    ];
  }

  // The Desktop tile adds the download status and keyboard controls below the well.
  draw(p, r, hits, focused = false) {
    const bar = { x: r.x, y: r.y + r.h - BAR, w: r.w, h: BAR };
    keyBar(p, hits, bar, this.cells(), this.ws.drawHeld);
    const footHeight = Math.max(BAR, style.load.height);
    const foot = { x: r.x, y: bar.y - 4 - footHeight, w: r.w, h: footHeight };
    const state = this.#session.snapshot();
    footBar(p, foot, 'index.html', state.load, focused && state.status === 'ready');

    const well = { x: r.x, y: r.y, w: r.w, h: Math.max(0, foot.y - 4 - r.y) };
    return this.drawWell(p, well, state, true);
  }

  drawPocket(p, r) {
    return this.drawWell(p, r, this.#session.snapshot(), false);
  }

  drawWell(p, r, { status, error }, showReady) {
    const inner = wellFrame(p, r, C.cb, style.appWellBorder);
    if (status === 'ready' && !showReady) return inner;
    const font = uiFont();
    const label = status === 'error' ? error || T.appNoIndex : status === 'loading' ? T.appLoading : T.appRunning;
    const text = !showReady && status === 'loading' ? label : fitText(font, label, inner.w - 12);
    p.text(font, inner.x + 6, inner.y + style.fieldTextTop, text, status === 'error' ? C.red : C.ct);
    return status === 'error' ? null : { ...inner, y: inner.y + STATUS, h: inner.h - STATUS };
  }
}
