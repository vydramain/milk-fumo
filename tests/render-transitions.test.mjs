import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';

class Element extends EventTarget {
  style = {};
  contentWindow = new EventTarget();
  paused = true;
  srcWrites = [];

  get src() { return this.srcWrites.at(-1); }
  set src(value) { this.srcWrites.push(value); }

  getAttribute(name) { return this[name] ?? null; }
  appendChild(child) { this.child = child; }
  setPointerCapture() {}
  focus() {}
  load() {}
  async play() {}
}

const item = (name, type = 'file') => ({ name, type, size: 4, mtime: '2026-01-01' });

async function openApp(t, { mobile, path, listings, theme = 'default', catalog = false }) {
  const effects = [];
  const catalogStates = [];
  const labels = new Map();
  const clips = [];
  const fills = [];
  const mounted = [];
  let pending;
  let rendering = false;
  let hits;
  const ratio = 2.625;
  const record = (type, value) => effects.push({ type, value, rendering });

  const canvas = new Element();
  const ctx = {
    canvas,
    fillRect(...bounds) { fills.push({ bounds, color: this.fillStyle }); },
    rect(...bounds) { clips.push(bounds); },
    setTransform() {}, createPattern() {}, drawImage() {},
    save() {}, beginPath() {}, clip() {}, restore() {},
  };
  canvas.getContext = () => ctx;
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0 });

  const win = Object.assign(new EventTarget(), { devicePixelRatio: ratio });
  const document = Object.assign(new EventTarget(), {
    getElementById: (id) => id === 'screen' ? canvas : null,
    querySelector: () => null,
    documentElement: {
      get clientWidth() { return innerWidth; },
      get clientHeight() { return innerHeight; },
    },
    createElement: (tag) => {
      const element = Object.assign(new Element(), { tagName: tag, getContext: () => ctx });
      element.style = new Proxy({}, {
        set(style, key, value) {
          if (tag === 'div' || tag === 'video') record('overlay', key);
          style[key] = value;
          return true;
        },
      });
      return element;
    },
    body: {
      append(element) {
        mounted.push(element);
        element.parentNode = this;
      },
      appendChild(element) { this.append(element); },
    },
  });
  const history = {
    state: null,
    replaceState(state, _title, href) {
      this.state = state;
      if (href !== undefined) globalThis.location = new URL(href, globalThis.location);
      record('history', globalThis.location.search);
    },
    pushState(state, title, href) { this.replaceState(state, title, href); },
  };
  win.history = history;
  const [width, height] = mobile ? [393, 852] : [1121, 721];
  Object.assign(globalThis, {
    window: win, document, history,
    innerWidth: width, innerHeight: height, devicePixelRatio: ratio,
    screen: { width, height },
    matchMedia: () => ({ matches: mobile }),
    localStorage: { getItem: () => theme },
    location: new URL('http://localhost/?open=' + path),
    requestAnimationFrame: (callback) => { pending = callback; },
  });

  t.mock.method(globalThis, 'fetch', async (url) => {
    record('fetch', url);
    if (Object.hasOwn(listings, url)) return Response.json(listings[url]);
    if (url.endsWith('/index.html')) return new Response('<!doctype html>');
    return new Response(null, { status: 404 });
  });

  const { Paint } = await import('../site/js/paint.js');
  const { Pocket } = await import('../site/js/pocket.js');
  const { Workspace } = await import('../site/js/workspace.js');
  t.mock.method(Paint.prototype, 'text', function (font, x, y, label) {
    labels.set(label, [x * this.dpr / ratio, y * this.dpr / ratio]);
  });
  const shell = mobile ? Pocket : Workspace;
  const render = shell.prototype.render;
  t.mock.method(shell.prototype, 'render', function (...args) {
    rendering = true;
    const top = catalog ? this.pmc.top : null;
    try {
      const result = render.apply(this, args);
      hits = this.hits.list.map(({ r, on }) => ({ ...r, actions: Object.keys(on) }));
      if (catalog) catalogStates.push({ before: top, after: this.pmc.top });
      return result;
    } finally {
      rendering = false;
    }
  });

  function draw() {
    assert.ok(pending, 'a frame was requested');
    const callback = pending;
    pending = null;
    labels.clear();
    fills.length = 0;
    clips.length = 0;
    callback();
    return { clips: [...clips], hits };
  }
  function resize(width = innerWidth, height = innerHeight) {
    Object.assign(globalThis, { innerWidth: width, innerHeight: height });
    win.dispatchEvent(new Event('resize'));
  }
  function tap(label) {
    assert.ok(labels.has(label), label + ' is visible');
    const [clientX, clientY] = labels.get(label);
    for (const type of ['pointerdown', 'pointerup']) {
      canvas.dispatchEvent(Object.assign(new Event(type), { clientX, clientY }));
    }
  }
  function key(code) {
    for (const type of ['keydown', 'keyup']) win.dispatchEvent(Object.assign(new Event(type), { code }));
  }

  await import('../site/js/main.js?test=' + encodeURIComponent(t.name));
  await setImmediate();
  const { C, style } = await import('../site/js/theme.js');

  return { effects, catalogStates, labels, fills, mounted, canvas, ratio, C, style, draw, resize, tap, key };
}

for (const mobile of [false, true]) {
  const shell = mobile ? 'Pocket' : 'Desktop';
  test(shell + ' changes the active file URL and starts its load before the next frame', async (t) => {
    const dir = 'render-' + shell.toLowerCase();
    const app = await openApp(t, {
      mobile, path: dir + '/first.png',
      listings: { ['/content/' + dir + '/']: [item('first.png'), item('second.png')] },
    });
    app.draw();
    app.effects.length = 0;

    if (mobile) app.tap('Next');
    else app.key('ArrowRight');
    const nextPath = dir + '/second.png';
    const beforeDraw = {
      url: location.searchParams.get('open'),
      requests: app.effects.filter(({ type }) => type === 'fetch').map(({ value }) => value),
    };

    await setImmediate();
    const effectsBeforeFrames = app.effects.length;
    const first = app.draw();
    app.resize();
    const second = app.draw();
    assert.ok(first.clips.length && first.hits.length, 'the real shell paints clips and registers input areas');
    assert.deepEqual(second, first, 'the same state produces the same geometry and input areas');
    assert.equal(location.searchParams.get('open'), nextPath, 'the command selects the second file');
    assert.deepEqual({
      beforeDraw,
      drawingEffects: app.effects.slice(effectsBeforeFrames),
    }, {
      beforeDraw: { url: nextPath, requests: ['/content/' + nextPath] },
      drawingEffects: [],
    }, 'network and URL changes belong to the file transition');
  });
}

test('Pocket catalog Back loads the parent and frame construction preserves its scroll state', async (t) => {
  const app = await openApp(t, {
    mobile: true, path: 'render-folders/nested', catalog: true,
    listings: {
      '/content/render-folders/': [item('nested', 'directory')],
      '/content/render-folders/nested/': [item('inside.md')],
    },
  });
  app.draw();
  assert.ok(app.labels.has('/render-folders/nested/'));

  const [clientX, clientY] = app.labels.get('Name');
  app.canvas.dispatchEvent(Object.assign(new Event('wheel', { cancelable: true }), {
    clientX, clientY, deltaY: -100,
  }));
  app.draw();
  const scrollFrame = app.catalogStates.at(-1);

  app.tap('Back');
  await setImmediate();
  const urlBeforeDraw = location.searchParams.get('open');
  const first = app.draw();
  assert.ok(app.labels.has('/render-folders/'), 'Back opened the parent directory');
  app.resize();
  assert.deepEqual(app.draw(), first);
  assert.deepEqual({ urlBeforeDraw, scrollFrame }, {
    urlBeforeDraw: 'render-folders',
    scrollFrame: { before: 0, after: 0 },
  }, 'the Back and scroll transitions must leave state ready to draw');
});

test('Pocket catalog restores its landscape scroll after the listing fits in portrait', async (t) => {
  const entries = Array.from({ length: 18 }, (_, i) => item(`file-${String(i + 1).padStart(2, '0')}.md`));
  const app = await openApp(t, {
    mobile: true, path: 'render-scroll/list', catalog: true,
    listings: {
      '/content/render-scroll/': [item('list', 'directory')],
      '/content/render-scroll/list/': entries,
    },
  });
  const visibleFiles = () => entries.map(({ name }) => name).filter((name) => app.labels.has(name));

  app.resize(852, 393);
  app.draw();
  assert.equal(visibleFiles()[0], 'file-01.md', 'the landscape listing starts at the first file');
  const [clientX, clientY] = app.labels.get('Name');
  for (let i = 0; i < entries.length; i += 3) {
    app.canvas.dispatchEvent(Object.assign(new Event('wheel', { cancelable: true }), {
      clientX, clientY, deltaY: 100,
    }));
  }

  app.draw();
  const scrolledFiles = visibleFiles();
  const requestedTop = app.catalogStates.at(-1).after;
  assert.ok(requestedTop > 0, 'the scroll command moves the landscape listing');
  assert.equal(scrolledFiles.at(-1), 'file-18.md', 'landscape reaches the end of the listing');

  app.resize(393, 852);
  app.draw();
  const portraitTop = app.catalogStates.at(-1).after;
  assert.deepEqual(visibleFiles(), entries.map(({ name }) => name),
    'portrait displays the entire listing inside its available area');

  app.resize(852, 393);
  app.draw();
  assert.deepEqual({
    portraitTop,
    restoredTop: app.catalogStates.at(-1).after,
    restoredFiles: visibleFiles(),
  }, {
    portraitTop: requestedTop,
    restoredTop: requestedTop,
    restoredFiles: scrolledFiles,
  }, 'drawing the taller viewport preserves the requested scroll for the return to landscape');
});

function insetBounds([left, top, width, height], inset) {
  return [left + inset, top + inset, width - 2 * inset, height - 2 * inset];
}

for (const [name, tag, kind] of [['demo.exe', 'div', 'iframe'], ['clip.webm', 'video', 'video']]) {
  test('Pocket places the ' + kind + ' overlay after building the frame, including on rotation', async (t) => {
    const app = await openApp(t, {
      mobile: true, theme: 'win-55', path: 'render-overlay/' + name,
      listings: { '/content/render-overlay/': [item('demo.exe', 'directory'), item('clip.webm')] },
    });
    const game = tag === 'div';
    const color = game ? app.C.cb : app.C.crust;
    const border = game ? app.style.appWellBorder : app.style.media.wellBorder;
    let original = app.mounted.find((element) => element.tagName === tag);
    if (game) original.child.dispatchEvent(new Event('load'));
    app.effects.length = 0;

    for (const [width, height] of [[393, 852], [852, 393]]) {
      app.resize(width, height);
      app.draw();
      const overlays = app.mounted.filter((element) => element.tagName === tag);
      assert.equal(overlays.length, 1, 'rotation keeps a single overlay');
      original ??= overlays[0];
      assert.equal(overlays[0], original, 'rotation repositions the same overlay');

      const { left, top, width: cssWidth, height: cssHeight } = original.style;
      const bounds = [left, top, cssWidth, cssHeight].map((value) => parseFloat(value) * app.ratio);
      const area = ({ bounds: [, , w, h] }) => w * h;
      const [well] = app.fills.filter(({ color: fill }) => fill === color)
        .sort((a, b) => area(b) - area(a));
      assert.ok(well, 'the Canvas paints the overlay well');
      const scale = Math.floor(Math.min(app.canvas.width, app.canvas.height) / 240);
      assert.deepEqual(bounds.map(Math.round), insetBounds(well.bounds, border * scale),
        'CSS overlay position and size match the painted well in device pixels');
    }

    const overlayWrites = app.effects.filter(({ type, rendering }) => type === 'overlay' && rendering);
    assert.equal(overlayWrites.length, 0, 'the overlay is applied after frame construction');
  });
}
