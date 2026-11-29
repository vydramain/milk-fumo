import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';

globalThis.document = { createElement: () => ({ getContext: () => ({}) }) };

const media = await import('../site/js/media.js');
const apps = await import('../site/js/app.js');
const { Paint } = await import('../site/js/paint.js');
const { Pocket } = await import('../site/js/pocket.js');
const { Workspace } = await import('../site/js/workspace.js');
const themes = await import('../site/js/theme.js');
const { setTheme, theme: initialTheme } = themes;

class Element extends EventTarget {
  children = [];
  style = {};
  parentNode = null;
  src = '';

  appendChild(child) {
    this.children.push(child);
    child.parentNode = this;
  }

  append(child) { this.appendChild(child); }

  remove() {
    if (!this.parentNode) return;
    this.parentNode.children = this.parentNode.children.filter((child) => child !== this);
    this.parentNode = null;
  }

  getAttribute(name) { return this[name] || null; }
  removeAttribute(name) { delete this[name]; }
}

class MediaElement extends Element {
  currentTime = 0;
  duration = 60;
  paused = true;
  videoWidth = 640;
  videoHeight = 360;

  get ended() { return this.currentTime >= this.duration; }
  load() { this.pause(); this.currentTime = 0; }
  async play() { this.paused = false; }
  pause() { this.paused = true; }
}

class Frame extends Paint {
  labels = [];
  images = [];

  constructor(w, h) { super({ canvas: { width: w, height: h } }, 1); }

  fill() {}
  bevel() {}
  dither() {}
  clip() {}
  unclip() {}
  text(_font, x, y, label) { this.labels.push({ x, y, label }); }
  image(source) { this.images.push(source); }
}

function setup(t, dir) {
  const videos = [];
  const frames = [];
  const requests = new Map();
  const body = new Element();
  const enterFull = async function () { document.fullscreenElement = this; };
  const document = {
    body,
    documentElement: { requestFullscreen: enterFull },
    fullscreenElement: null,
    async exitFullscreen() { this.fullscreenElement = null; },
    createElement(tag) {
      if (tag === 'video') {
        const video = new MediaElement();
        videos.push(video);
        return video;
      }
      assert.ok(tag === 'div' || tag === 'iframe', `unexpected DOM element: ${tag}`);
      const element = new Element();
      if (tag === 'iframe') {
        let source = '';
        element.navigations = [];
        Object.defineProperty(element, 'src', {
          get: () => source,
          set(value) {
            element.navigations.push(value);
            source = value;
          },
        });
        element.contentWindow = new EventTarget();
        element.requestFullscreen = enterFull;
        frames.push(element);
      }
      return element;
    },
  };
  const previous = globalThis.document;
  globalThis.document = document;
  globalThis.Audio = MediaElement;
  setTheme('default');
  t.after(() => {
    setTheme(initialTheme);
    globalThis.document = previous;
    delete globalThis.Audio;
  });
  const files = [
    { name: 'demo.exe', type: 'directory' },
    { name: 'first.webm', type: 'file' },
    { name: 'second.webm', type: 'file' },
  ].map((entry) => ({ ...entry, mtime: '2026-11-27' }));
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    if (!requests.has(url)) requests.set(url, []);
    requests.get(url).push(signal);
    if (url === `/content/${dir}/`) return Response.json(files);
    if (url.endsWith('/index.html')) return new Response('<title>Demo</title>');
    return new Response(null, { status: 404 });
  });
  return { body, document, videos, frames, requests };
}

function draw(shell, w, h) {
  const frame = new Frame(w, h);
  shell.render(frame, w, h);
  shell.applyOverlays();
  return frame;
}

function tap(pocket, label) {
  const control = draw(pocket, 393, 852).labels.find((text) => text.label === label);
  assert.ok(control, `missing "${label}" control`);
  pocket.pointerDown(control.x, control.y);
  pocket.pointerUp(control.x, control.y);
}

function key(code, extra = {}) { return { code, ...extra }; }

function iframeKey(frame, type, code, extra = {}) {
  const event = Object.assign(new Event(type, { cancelable: true }), key(code, extra));
  frame.contentWindow.dispatchEvent(event);
  return event.defaultPrevented;
}

test('Desktop video keeps the same playback through a theme switch and Full', async (t) => {
  const dir = 'desktop-session';
  const { document, videos } = setup(t, dir);
  const workspace = new Workspace(() => {}, {
    link: `${dir}/first.webm`,
    toggleTheme: () => setTheme('win-55'),
  });
  await setImmediate();
  const [video] = videos;
  assert.equal(draw(workspace, 900, 680).images[0], video);
  video.currentTime = 18;
  const source = video.src;
  assert.equal(video.paused, false);

  workspace.key(key('F2', { shiftKey: true }));
  assert.equal(themes.theme, 'win-55');
  workspace.key(key('KeyF', { shiftKey: true }));
  assert.equal(document.fullscreenElement, document.documentElement);
  assert.equal(draw(workspace, 900, 680).images[0], video);
  assert.deepEqual([video.src, video.currentTime, video.paused], [source, 18, false]);

  workspace.key(key('KeyF', { shiftKey: true }));
  assert.equal(document.fullscreenElement, null);
  assert.equal(draw(workspace, 900, 680).images[0], video);
  workspace.key(key('ArrowRight'));
  assert.deepEqual([video.src, video.currentTime, video.paused], [source, 23, false]);
  assert.equal(videos.length, 1);
});

test('Pocket video keeps its live track and overlay through Full and a theme switch', async (t) => {
  const dir = 'pocket-video-session';
  const { body, videos } = setup(t, dir);
  const pocket = new Pocket(() => {}, { stub: {} });
  pocket.stub = null;
  await pocket.go(`${dir}/first.webm`);
  draw(pocket, 393, 852);
  tap(pocket, 'Next');
  const [video] = videos;
  const source = video.src;
  assert.ok(source.endsWith('/second.webm'), 'Next selects the second video');
  video.currentTime = 21;

  tap(pocket, 'Full');
  setTheme('win-55');
  draw(pocket, 852, 393);
  assert.equal(video.parentNode, body);
  assert.equal(video.style.width, '852px');
  assert.deepEqual([video.src, video.currentTime, video.paused], [source, 21, false]);

  pocket.pointerDown(30, 30);
  pocket.pointerUp(30, 30);
  draw(pocket, 393, 852);
  assert.equal(video.parentNode, body);
  assert.equal(video.style.display, 'block');
  assert.deepEqual([video.src, video.currentTime, video.paused], [source, 21, false]);
  assert.equal(videos.length, 1);

  tap(pocket, 'Stop');
  assert.deepEqual([video.currentTime, video.paused], [0, true]);
});

test('closing a Pocket video detaches the overlay and stops reactions to pending media events', async (t) => {
  const dir = 'closed-video-session';
  const { body, videos, requests } = setup(t, dir);
  const requestDraw = t.mock.fn();
  const pocket = new Pocket(requestDraw, { stub: {} });
  pocket.stub = null;
  await pocket.go(`${dir}/first.webm`);
  await setImmediate();
  draw(pocket, 393, 852);
  const [video] = videos;
  assert.equal(video.parentNode, body);

  tap(pocket, 'Back');
  assert.equal(video.parentNode, null);
  assert.equal(video.paused, true);
  assert.ok(requests.get(`/content/${dir}/first.webm`)[0].aborted, 'closing releases the track download');
  requestDraw.mock.resetCalls();
  for (const type of ['timeupdate', 'loadeddata', 'loadedmetadata', 'error']) {
    video.dispatchEvent(new Event(type));
  }
  assert.equal(requestDraw.mock.callCount(), 0, 'disposed video events must not request frames');
});

test('Pocket keeps the same iframe visible and loaded when returning from Full', async (t) => {
  const dir = 'pocket-app-session';
  const { body, frames } = setup(t, dir);
  const pocket = new Pocket(() => {}, { stub: {} });
  pocket.stub = null;
  await pocket.go(`${dir}/demo.exe`);
  await setImmediate();
  const [frame] = frames;
  frame.dispatchEvent(new Event('load'));
  const wrapper = frame.parentNode;
  const source = frame.src;

  tap(pocket, 'Full');
  setTheme('win-55');
  draw(pocket, 852, 393);
  assert.equal(wrapper.style.width, '852px');
  assert.equal(wrapper.style.display, 'block');

  pocket.back();
  draw(pocket, 393, 852);
  assert.equal(frames.length, 1);
  assert.equal(frame.parentNode, wrapper);
  assert.equal(wrapper.parentNode, body);
  assert.equal(wrapper.style.display, 'block');
  assert.deepEqual(frame.navigations, [source]);
  assert.equal(source, `/content/${dir}/demo.exe/index.html`);
});

test('a live iframe receives app keys and its shell shortcuts stop working after close', async (t) => {
  const dir = 'closed-app-session';
  const { document, frames } = setup(t, dir);
  const requestDraw = t.mock.fn();
  const pocket = new Pocket(requestDraw, { stub: {} });
  pocket.stub = null;
  await pocket.go(`${dir}/demo.exe`);
  await setImmediate();
  const [frame] = frames;
  frame.dispatchEvent(new Event('load'));
  const wrapper = frame.parentNode;
  const received = [];
  for (const type of ['keydown', 'keyup']) {
    frame.contentWindow.addEventListener(type, (e) => received.push([e.type, e.code]));
    assert.equal(iframeKey(frame, type, 'ArrowLeft'), false);
    assert.equal(iframeKey(frame, type, 'KeyF', { shiftKey: true, repeat: true }), true);
    assert.equal(iframeKey(frame, type, 'KeyF', { shiftKey: true, ctrlKey: true }), false);
  }
  assert.deepEqual(received, [
    ['keydown', 'ArrowLeft'], ['keydown', 'KeyF'],
    ['keyup', 'ArrowLeft'], ['keyup', 'KeyF'],
  ]);
  assert.equal(document.fullscreenElement, null, 'autorepeat does not execute the Full command');
  assert.equal(iframeKey(frame, 'keydown', 'KeyF', { shiftKey: true }), true);
  assert.equal(document.fullscreenElement, frame);
  await document.exitFullscreen();
  assert.equal(iframeKey(frame, 'keydown', 'Digit0', { shiftKey: true }), true);
  assert.deepEqual(frame.navigations, [frame.src, frame.src], 'Shift+0 restarts the live iframe');
  assert.equal(iframeKey(frame, 'keydown', 'KeyQ', { shiftKey: true }), true);
  assert.equal(wrapper.parentNode, null, 'the close shortcut removes the app from the page');

  requestDraw.mock.resetCalls();
  iframeKey(frame, 'keydown', 'Digit0', { shiftKey: true });
  assert.equal(requestDraw.mock.callCount(), 0, 'a disposed iframe cannot restart its app');
});

test('a headless playback owner exposes track, position and playback through its command interface', async (t) => {
  setup(t, 'headless-playback');
  assert.equal(typeof media.Playback, 'function', 'Playback should be usable independently of its views');
  const player = new media.Playback('audio', 'headless-playback', [{ name: 'sample.mp3' }], 0, () => {});
  t.after(() => player.dispose());

  const state = () => {
    const { path, position, playing } = player.snapshot();
    return { path, position, playing };
  };
  const path = 'headless-playback/sample.mp3';
  assert.deepEqual(state(), { path, position: 0, playing: false });
  await player.play();
  player.seekBy(12);
  assert.deepEqual(state(), { path, position: 12, playing: true });
  player.stop();
  assert.deepEqual(state(), { path, position: 0, playing: false });
});

test('a headless app session owns iframe loading, messages and restart', async (t) => {
  const dir = 'headless-app';
  const { frames } = setup(t, dir);
  assert.equal(typeof apps.AppSession, 'function', 'AppSession should be usable independently of its views');
  const app = new apps.AppSession(dir, 'demo.exe', () => {});
  t.after(() => app.dispose());
  assert.equal(app.snapshot().status, 'loading');
  await setImmediate();

  const [frame] = frames;
  const url = `/content/${dir}/demo.exe/index.html`;
  assert.deepEqual(frame.navigations, [url]);
  frame.dispatchEvent(new Event('load'));
  assert.equal(app.snapshot().status, 'ready');
  const data = { type: 'ERROR', text: 'app failed' };
  app.message({ data, source: new EventTarget() });
  assert.equal(app.snapshot().status, 'ready', 'foreign windows cannot change the session status');
  app.message({ data, source: frame.contentWindow });
  const { status, error } = app.snapshot();
  assert.deepEqual({ status, error }, { status: 'error', error: 'app failed' });

  app.restart();
  assert.equal(app.snapshot().status, 'loading');
  assert.equal(app.snapshot().error, '');
  assert.equal(frames.length, 1);
  assert.deepEqual(frame.navigations, [url, url]);
});
