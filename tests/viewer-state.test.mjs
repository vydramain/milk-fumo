import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';

globalThis.document = { createElement: () => ({ getContext: () => ({}) }) };

const image = await import('../site/js/image.js');
const note = await import('../site/js/note.js');
const { Paint } = await import('../site/js/paint.js');
const { textWidth } = await import('../site/js/font.js');
const { Pocket } = await import('../site/js/pocket.js');
const { Workspace } = await import('../site/js/workspace.js');
const themes = await import('../site/js/theme.js');

const right = (r) => r.x + r.w;
const bottom = (r) => r.y + r.h;
const inBox = (r, x, y) => x >= r.x && x < right(r) && y >= r.y && y < bottom(r);

class Frame extends Paint {
  labels = [];
  fills = [];
  images = [];
  clips = [];

  constructor(w, h) { super({ canvas: { width: w, height: h } }, 1); }
  fill(x, y, w, h, color) { this.fills.push({ x, y, w, h, color }); }
  bevel() {}
  dither() {}
  clip(r) { this.clips.push(r); }
  unclip() { this.clips.pop(); }
  image(source, x, y, w, h) { this.images.push({ source, x, y, w, h }); }
  text(font, x, y, label, color, scale = 1) {
    this.labels.push({ x, y, label, color, w: textWidth(font, label, scale), clip: this.clips.at(-1) });
  }
  label(value) {
    return this.labels.find(({ label }) => typeof value === 'string' ? label === value : value.test(label));
  }
}

function fakeImages(t) {
  const images = [];
  globalThis.Image = class extends EventTarget {
    #src = '';
    complete = true;
    naturalWidth = 0;
    naturalHeight = 0;

    constructor() { super(); images.push(this); }
    get src() { return this.#src; }
    set src(value) {
      this.#src = value;
      this.complete = !value;
      this.naturalWidth = 0;
      this.naturalHeight = 0;
    }

    finish(w, h) {
      this.naturalWidth = w;
      this.naturalHeight = h;
      this.complete = true;
      this.dispatchEvent(new Event(w && h ? 'load' : 'error'));
    }
  };
  t.after(() => { delete globalThis.Image; });
  return images;
}

let caseId = 0;

function pendingFile(t, name) {
  const dir = 'viewer-' + ++caseId;
  const path = dir + '/' + name;
  let respond;
  t.mock.method(globalThis, 'fetch', (url) => {
    if (url === '/content/' + dir + '/') {
      return Promise.resolve(Response.json([{ name, type: 'file', size: 4, mtime: '2026-01-01' }]));
    }
    assert.equal(url, '/content/' + path);
    return new Promise((resolve) => { respond = resolve; });
  });
  return { dir, path, async respond(response) {
    assert.equal(typeof respond, 'function', 'the viewer requested ' + path);
    respond(response);
    await setImmediate();
  } };
}

async function openViewer(t, shell, name) {
  const file = pendingFile(t, name);
  let viewer;
  if (shell === 'Desktop') viewer = new Workspace(() => {}, { link: file.path });
  else {
    viewer = new Pocket(() => {}, { stub: {} });
    viewer.stub = null;
    await viewer.openLink(file.path);
  }
  await setImmediate();

  t.after(() => {
    if (shell === 'Desktop') viewer.panes.get(viewer.focus)?.body.dispose();
    else {
      viewer.note?.dispose();
      viewer.image?.dispose();
    }
    themes.setTheme('default');
  });

  return { viewer, file };
}

function draw(viewer, w, h) {
  const frame = new Frame(w, h);
  viewer.render(frame, w, h);
  return frame;
}

function openLabel(viewer, frame, label) {
  const ink = frame.label(label);
  assert.ok(ink?.clip && inBox(ink.clip, ink.x + 1, ink.y + 1), label + ' is visible');
  const { x, y } = ink;
  viewer.pointerDown(x + 1, y + 1);
  viewer.pointerUp(x + 1, y + 1);
}

test('note state loads Markdown and reports failure without Canvas', async (t) => {
  assert.equal(typeof note.NoteState, 'function', 'note loading needs a headless state owner');
  const file = pendingFile(t, 'state.md');
  const state = new note.NoteState(file.path, () => {});
  t.after(() => state.dispose());
  assert.equal(state.address, file.path);
  assert.equal(state.status, 'loading');

  await file.respond(new Response('## Ready'));
  assert.equal(state.status, 'ready');
  assert.deepEqual(state.blocks, [{ type: 'h2', text: 'Ready' }]);

  const failingFile = pendingFile(t, 'missing.md');
  const failing = new note.NoteState(failingFile.path, () => {});
  t.after(() => failing.dispose());
  await failingFile.respond(new Response(null, { status: 404 }));
  assert.equal(failing.status, 'error');
  assert.equal(failing.address, failingFile.path);
});

test('image state waits for decoding and reports errors without Canvas', async (t) => {
  assert.equal(typeof image.ImageState, 'function', 'image loading and decoding need a headless state owner');
  const images = fakeImages(t);
  const file = pendingFile(t, 'state.png');
  const state = new image.ImageState(file.dir, [{ name: 'state.png' }], 0, () => {});
  t.after(() => state.dispose());
  assert.equal(state.address, file.path);
  assert.equal(state.status, 'loading');

  await file.respond(new Response('bytes'));
  assert.equal(state.status, 'loading', 'a complete response has yet to decode');
  images.at(-1).finish(21, 15);
  assert.equal(state.status, 'ready');

  const bad = pendingFile(t, 'corrupt.png');
  state.open(bad.dir, [{ name: 'corrupt.png' }], 0);
  assert.equal(state.status, 'loading');
  await bad.respond(new Response('corrupt bytes'));
  images.at(-1).finish(0, 0);
  assert.equal(state.status, 'error');
  assert.equal(state.address, bad.path);

  const missing = pendingFile(t, 'missing.png');
  state.open(missing.dir, [{ name: 'missing.png' }], 0);
  await missing.respond(new Response(null, { status: 404 }));
  assert.equal(state.status, 'error');
  assert.equal(state.address, missing.path);
});

test('selecting an image again retries a failed decode with a fresh download', async (t) => {
  const images = fakeImages(t);
  const dir = 'viewer-decode-retry';
  const entries = [{ name: 'retry.png' }];
  const responses = [new Response('corrupt bytes'), new Response('replacement bytes')];
  const fetch = t.mock.method(globalThis, 'fetch', async () => responses.shift());
  const state = new image.ImageState(dir, entries, 0, () => {});
  t.after(() => state.dispose());

  await setImmediate();
  assert.ok(images.at(-1)?.src);
  images.at(-1).finish(0, 0);
  assert.equal(state.status, 'error');

  state.open(dir, entries, 0);
  await setImmediate();
  const url = '/content/' + dir + '/retry.png';
  assert.deepEqual(fetch.mock.calls.map(({ arguments: [path] }) => path), [url, url],
    'reselection downloads new bytes for the same path');
  assert.equal(state.status, 'loading');
  assert.ok(images.at(-1)?.src);
  images.at(-1).finish(21, 15);
  assert.equal(state.status, 'ready');
});

for (const [shell, width, height] of [['Desktop', 420, 280], ['Pocket', 240, 320]]) {
  test(shell + ' shows image loading through decoding and then shows a decode error', async (t) => {
    const images = fakeImages(t);
    const { viewer, file } = await openViewer(t, shell, 'corrupt.png');
    const fetching = draw(viewer, width, height);
    assert.ok(fetching.label('load'), 'loading is visible while the image fetch is pending');
    assert.deepEqual(fetching.images, []);

    await file.respond(new Response('corrupt bytes'));
    const decoder = images.at(-1);
    assert.ok(decoder.src, 'downloaded bytes are handed to the decoder');
    const decoding = draw(viewer, width, height);

    decoder.finish(0, 0);
    const failed = draw(viewer, width, height);
    assert.match(failed.label(/^Could not load /)?.label ?? '', /corrupt\.png$/);
    assert.deepEqual(failed.images, []);
    assert.deepEqual(decoding.images, []);
    assert.ok(decoding.label('load'), shell + ' still shows loading while the image decoder is pending');
  });

  test(shell + ' centers images without upscaling and keeps thin images visible', async (t) => {
    const images = fakeImages(t);
    const { viewer, file } = await openViewer(t, shell, 'geometry.png');
    await file.respond(new Response('bytes'));
    const decoder = images.at(-1);
    assert.ok(decoder.src);

    const invisible = [];
    for (const theme of ['default', 'win-55']) {
      themes.setTheme(theme);
      for (const [w, h] of [[width, height], [height, width]]) {
        for (const [naturalW, naturalH] of [[21, 15], [1200, 800], [800, 1200], [2400, 2], [2, 2400]]) {
          decoder.finish(naturalW, naturalH);
          const frame = draw(viewer, w, h);
          assert.equal(frame.images.length, 1);
          const area = frame.fills.find((r) => r.color === themes.C.cb
            && inBox(r, frame.images[0].x, frame.images[0].y));
          assert.ok(area, 'the image is drawn inside its well');
          const img = frame.images[0];
          assert.equal(img.source, decoder);
          if (!(img.w > 0 && img.h > 0)) invisible.push(theme + ' ' + w + '×' + h + ': ' + naturalW + '×' + naturalH);
          assert.ok(img.w <= naturalW && img.h <= naturalH);
          assert.ok(right(img) <= right(area) && bottom(img) <= bottom(area));
          assert.ok(Math.abs(2 * (img.x - area.x) + img.w - area.w) <= 1);
          assert.ok(Math.abs(2 * (img.y - area.y) + img.h - area.h) <= 1);
          if (naturalW < 25 && naturalH < 25) assert.deepEqual([img.w, img.h], [naturalW, naturalH]);
          if (naturalW >= 800 && naturalH >= 800) {
            assert.ok(Math.abs(img.h - img.w * naturalH / naturalW) <= 1);
            assert.ok(Math.min(area.w - img.w, area.h - img.h) <= 4, 'a large image fits to a well edge');
          }
        }
      }
    }
    assert.deepEqual(invisible, [], shell + ' keeps thin images visible');
  });

  test(shell + ' preserves note link targets and scroll across theme and viewport changes', async (t) => {
    const opened = [];
    globalThis.window = { open: (...args) => opened.push(args) };
    t.after(() => { delete globalThis.window; });
    const { viewer, file } = await openViewer(t, shell, 'links.md');
    const loading = draw(viewer, width, height);
    assert.ok(loading.label('load'));
    assert.ok(!loading.label('First'));

    const filler = Array.from({ length: 17 }, (_, i) => 'Line' + (i + 1));
    await file.respond(new Response(['[First](../first.html)', ...filler.slice(0, 10), '[Last](https://example.test/end)', ...filler].join('\n\n')));
    const initial = draw(viewer, width, height);
    openLabel(viewer, initial, 'First');
    assert.deepEqual(opened, [['../first.html', '_blank', 'noopener,noreferrer']]);

    const first = initial.label('First');
    if (shell === 'Desktop') {
      for (let i = 0; i < 5; i++) assert.equal(viewer.wheel(first.x + 1, first.y + 1, 1), true);
    } else {
      const x = first.x + 1;
      const y = bottom(first.clip) - 10;
      viewer.pointerDown(x, y);
      viewer.pointerMove(x, y - 174);
      viewer.pointerUp(x, y - 174);
    }
    const scrolled = draw(viewer, width, height);
    openLabel(viewer, scrolled, 'Last');
    assert.deepEqual(opened.at(-1), ['https://example.test/end', '_blank', 'noopener,noreferrer']);

    themes.setTheme('win-55');
    const changed = draw(viewer, width, height);
    openLabel(viewer, changed, 'Last');
    assert.equal(opened.length, 3, 'the link stays clickable after a theme change');
    assert.deepEqual(opened.at(-1), ['https://example.test/end', '_blank', 'noopener,noreferrer']);
    draw(viewer, width, 1600);
    const restored = draw(viewer, width, height);
    assert.equal(restored.label('Last')?.y, changed.label('Last').y,
      shell + ' restores the same scroll after temporarily fitting the entire note');
  });
}

test('Desktop applies End pressed during note loading when the note becomes ready', async (t) => {
  const { viewer, file } = await openViewer(t, 'Desktop', 'deferred.md');
  const width = 420, height = 280;
  assert.ok(draw(viewer, width, height).label('load'));
  assert.equal(viewer.key({ code: 'End' }), true);

  const filler = Array.from({ length: 32 }, (_, i) => 'Line' + (i + 1));
  await file.respond(new Response(['StartHere', ...filler, 'EndHere'].join('\n\n')));
  const ready = draw(viewer, width, height);
  const end = ready.label('EndHere');
  assert.ok(end?.clip && inBox(end.clip, end.x, end.y), 'End pressed while loading reveals the final paragraph');
  assert.ok(!ready.label('StartHere'), 'the start of the note is above the viewport');
});

test('Desktop and Pocket keep a failed long note label inside the viewer', async (t) => {
  const name = 'unavailable-'.repeat(16) + '.md';
  const dir = 'viewer-missing';
  const path = dir + '/' + name;
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url === '/content/' + dir + '/') {
      return Response.json([{ name, type: 'file', size: 4, mtime: '2026-01-01' }]);
    }
    assert.equal(url, '/content/' + path);
    return new Response(null, { status: 404 });
  });
  const desktop = new Workspace(() => {}, { link: path });
  const pocket = new Pocket(() => {}, { stub: {} });
  pocket.stub = null;
  await pocket.openLink(path);
  await setImmediate();
  const measurements = [desktop, pocket].map((viewer) => {
    const frame = draw(viewer, 240, 320);
    const error = frame.label(/^Could not load /);
    assert.ok(error, 'the failed note displays an error');
    assert.equal(error.color, themes.C.red);
    const well = frame.fills.find((r) => r.color === themes.C.inset && inBox(r, error.x, error.y));
    assert.ok(well, 'the note error begins inside its well');
    return error.x + error.w <= right(well);
  });
  assert.deepEqual(measurements, [true, true],
    'both shells measure the error against the available width');
});
