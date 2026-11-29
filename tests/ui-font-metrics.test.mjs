import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';

const themes = ['default', 'win-55'];
const entry = (i) => ({ name: 'Wide directory entry ' + i + '.txt', type: 'file', size: 120, mtime: '2020-01-01' });
const note = [
  '# Wide headings wrap at a fixed edge',
  '',
  'Read [the guide](guide.md) or press [Enter] to continue with the next file.',
  '',
  'Short lines also have a predictable baseline.',
].join('\n');

async function measureFontLoad(outcome) {
  const face = Promise.withResolvers();
  let requested;
  const canvasContext = {
    measureText: (label) => ({
      width: [...label].reduce((width, ch) => width + (' il.'.includes(ch) ? 4 : 'MW'.includes(ch) ? 9 : 7), 0),
    }),
  };
  const element = () => Object.assign(new EventTarget(), {
    style: {}, appendChild() {}, getAttribute() { return null; },
  });
  const video = () => Object.assign(element(), {
    parentNode: {}, currentTime: 0, duration: 60, readyState: 1, paused: true, load() {},
  });
  const iframeWindow = new EventTarget();
  globalThis.document = {
    createElement(tag) {
      if (tag === 'video') return video();
      if (tag === 'canvas') return { getContext: () => canvasContext };
      if (tag === 'iframe') return Object.assign(element(), { contentWindow: iframeWindow });
      return element();
    },
    fonts: { add() {} },
    body: { appendChild() {} },
  };
  globalThis.FontFace = class {
    constructor(family) { this.family = family; }
    load() { requested = this; return face.promise; }
  };
  globalThis.fetch = async (url) => {
    if (url.endsWith('/')) return Response.json(Array.from({ length: 25 }, (_, i) => entry(i)));
    if (url.endsWith('.md')) return new Response(note);
    if (url.endsWith('/demo.exe/index.html')) return new Response('<title>Demo</title>');
    return new Response(null, { status: 404 });
  };
  const Clock = globalThis.Date;
  globalThis.Date = class extends Clock {
    constructor(...args) { super(...(args.length ? args : ['2020-01-01T12:34:00Z'])); }
    static now() { return new Clock('2020-01-01T12:34:00Z').getTime(); }
  };

  const { Paint } = await import('../site/js/paint.js');
  const { fitText, textWidth, uiFont, win55FontReady } = await import('../site/js/font.js');
  const { Workspace } = await import('../site/js/workspace.js');
  const { Pocket, layoutOf } = await import('../site/js/pocket.js');
  const { leaf, newLayout, split } = await import('../site/js/layout.js');
  const { Player } = await import('../site/js/media.js');
  const { AppPane } = await import('../site/js/app.js');
  const { layout, parse } = await import('../site/js/markdown.js');
  const { setTheme } = await import('../site/js/theme.js');
  const { rasterRect, view } = await import('../site/js/view.js');
  assert.ok(requested, 'the UI requested the Win-55 font');

  class Frame extends Paint {
    labels = [];
    baselines = [];
    controls = [];

    constructor(w, h, scale) {
      super({ canvas: { width: Math.round(w * scale), height: Math.round(h * scale) } }, scale);
    }

    fill() {}
    dither() {}
    clip() {}
    unclip() {}
    bevel({ x, y, w, h }) { this.controls.push(rasterRect(x, y, w, h, this.dpr)); }
    text(font, x, y, text, _color, scale = 1) {
      const w = textWidth(font, text, scale);
      if (text && w > 0) {
        this.labels.push([text, Math.round(x * this.dpr), Math.round((x + w) * this.dpr)]);
        // The bitmap's last cell row is clearance below the baseline.
        const ascent = font.ascent ?? font.rows - 1;
        this.baselines.push([text, Math.round(y * this.dpr) + ascent * scale * this.dpr]);
      }
      return x + w;
    }
  }

  const workspace = new Workspace(() => {}, { toggleTheme() {} });
  const [noteId, catalogId] = workspace.panes.keys();
  const desktopVideo = new Player(workspace, 'video', 'video', [{ name: 'Test clip.webm' }], 0);
  workspace.panes.set('video', { label: 'Test clip', tab: 'Video', body: desktopVideo });
  workspace.L = newLayout(split('h', leaf([noteId]), split('v', leaf([catalogId]), leaf(['video']))));
  const pocket = new Pocket(() => {}, { toggleTheme() {} });
  for (const tab of ['pmc', 'Video', 'App']) pocket.open(tab);
  const pocketVideo = pocket.players.video = new Player(pocket, 'video', 'video', [{ name: 'Test clip.webm' }], 0);
  const app = pocket.app = new AppPane(pocket, 'games', 'demo.exe');
  await setImmediate();
  await pocket.changeDir('');
  app.message({ source: iframeWindow, data: { type: 'APP_READY' } });
  assert.equal(app.status, 'ready', 'the Pocket app fixture is ready');
  assert.equal(workspace.panes.get(noteId).body.state.status, 'ready', 'the Desktop note fixture is ready');
  assert.ok(pocket.pmc.entries.length, 'the Pocket catalog fixture is ready');

  function scene(shell, w, h, scale, dpr) {
    Object.assign(view, { ui: scale, dpr });
    const frame = new Frame(w, h, scale);
    shell.render(frame, w, h);
    shell.applyOverlays();
    return {
      labels: frame.labels,
      baselines: frame.baselines,
      controls: frame.controls,
      hits: shell.hits.list.map(({ r, on }) => [rasterRect(r.x, r.y, r.w, r.h, scale),
        ['click', 'press', 'wheel', 'scroll'].filter((action) => typeof on[action] === 'function')]),
    };
  }

  function desktop(mode, scale, dpr) {
    workspace.fullVideo = mode === 'video Full' ? desktopVideo : null;
    workspace.panelUntil = Infinity;
    workspace.L.max = mode === 'maximized' ? catalogId : null;
    workspace.setFocus(mode === 'video Full' ? 'video' : catalogId);
    return scene(workspace, 960, 540, scale, dpr);
  }

  function mobile(mode, width, height, dpr) {
    const { w, h, k } = layoutOf(Math.round(width * dpr), Math.round(height * dpr));
    pocket.activate({ catalog: 'pmc', note: 'Note', video: 'Video', app: 'App', 'video Full': 'Video', 'app Full': 'App' }[mode]);
    pocket.full = mode.endsWith('Full');
    const drawn = scene(pocket, w, h, k, dpr);
    if (pocket.full) {
      const style = mode === 'app Full' ? app.wrap.style : pocketVideo.element.style;
      drawn.controls.push([style.left, style.top, style.width, style.height]);
    }
    return drawn;
  }

  function snapshot() {
    const frames = {};
    const notes = {};
    for (const theme of themes) {
      setTheme(theme);
      for (const scale of [1, 1.5, 2]) {
        for (const dpr of [1.25, 2]) {
          for (const mode of ['tiles', 'maximized', 'video Full']) {
            frames[`${theme} Desktop ${scale}× DPR ${dpr} ${mode}`] = desktop(mode, scale, dpr);
          }
        }
      }
      for (const [width, height, dpr] of [[240, 320, 1], [375, 667, 1.5], [375, 667, 2], [393, 852, 2.625], [430, 932, 3]]) {
        const k = layoutOf(Math.round(width * dpr), Math.round(height * dpr)).k;
        for (const [orientation, w, h] of [['portrait', width, height], ['landscape', height, width]]) {
          for (const mode of ['catalog', 'note', 'video', 'app', 'video Full', 'app Full']) {
            frames[`${theme} Pocket ${k}× ${orientation} ${w}×${h} DPR ${dpr} ${mode}`] = mobile(mode, w, h, dpr);
          }
        }
      }
      const narrow = layout(parse(note), 94);
      notes[theme] = {
        lines: narrow.ops.filter(({ op }) => op === 'text').map(({ x, y, s }) => [x, y, s]),
        links: narrow.hits,
        height: narrow.height,
      };
    }
    return { frames, notes };
  }

  function fallbackInk(label) {
    setTheme('win-55');
    const x = 4, y = 3;
    const fills = [];
    const paint = new Paint({
      canvas: { width: 32, height: 24 },
      fillRect(left, top, w, h) { fills.push({ left, top, w, h }); },
    }, 1);
    const font = uiFont();
    const width = textWidth(font, label);
    const end = paint.text(font, x, y, label, '#000');
    return { x, y, width, height: font.rows, end, fills };
  }

  function canonicalAccent() {
    setTheme('win-55');
    const font = uiFont();
    const composed = 'é';
    const decomposed = composed.normalize('NFD');
    const width = textWidth(font, composed);
    return {
      width,
      decomposedWidth: textWidth(font, decomposed),
      fitted: fitText(font, decomposed + 'x', width).normalize('NFC'),
    };
  }

  function defaultCatalogRows() {
    setTheme('default');
    const scene = mobile('catalog', 240, 320, 1);
    return scene.labels.flatMap(([text, x], i) => {
      if (!text.startsWith('Wide directory entry ')) return [];
      const [, baseline] = scene.baselines[i];
      return [pocket.hits.find(x, baseline - 1, 'click')?.r];
    }).slice(0, 2);
  }

  const pending = snapshot();
  const pendingInk = ['!', 'é'].map(fallbackInk);
  const pendingAccent = canonicalAccent();
  if (outcome === 'ready') face.resolve(requested);
  else face.reject(new Error('font request failed'));
  assert.equal(await win55FontReady, outcome === 'ready');
  const settled = snapshot();
  return {
    pending,
    settled,
    pendingInk,
    failedInk: outcome === 'failed' ? ['!', 'é'].map(fallbackInk) : null,
    pendingAccent,
    settledAccent: canonicalAccent(),
    defaultRows: defaultCatalogRows(),
  };
}

if (!isMainThread) {
  parentPort.postMessage(await measureFontLoad(workerData));
} else {
  async function run(outcome) {
    const worker = new Worker(new URL(import.meta.url), { workerData: outcome });
    const [result] = await once(worker, 'message');
    return result;
  }

  const captures = Promise.all([run('ready'), run('failed')]);

  for (const [i, label, advance] of [[0, '!', 2], [1, 'é', 6]]) {
    test(`Win-55 keeps ${label} visible inside its advance with the fallback font`, async () => {
      const [ready, failed] = await captures;
      for (const [state, ink] of [['pending', ready.pendingInk[i]], ['failed', failed.failedInk[i]]]) {
        const { x, y, width, height, end, fills } = ink;
        assert.equal(width, advance, state + ' Win-55 reserves its normal width for ' + label);
        assert.equal(end, x + width, state + ' drawing advances by the reserved width');
        assert.ok(fills.some(({ w, h }) => w > 0 && h > 0), state + ' ' + label + ' paints visible pixels at 1×');
        for (const { left, top, w, h } of fills) {
          assert.ok(left >= x && left + w <= end && top >= y && top + h <= y + height,
            `${state} ${label} ink [${left}, ${left + w}) stays inside [${x}, ${end})`);
        }
      }
    });
  }

  test('Win-55 gives a decomposed accent the same width and fit as its composed form', async () => {
    const [ready, failed] = await captures;
    for (const [state, accent] of [['pending', ready.pendingAccent], ['loaded', ready.settledAccent], ['failed', failed.settledAccent]]) {
      const { width, decomposedWidth, fitted } = accent;
      assert.deepEqual([decomposedWidth, fitted], [width, 'é'],
        state + ' decomposed é fits at the composed advance and retains the accent');
    }
  });

  test('Default Pocket catalog retains the 16-pixel row height for taps', async () => {
    const [ready] = await captures;
    const [first, second] = ready.defaultRows;
    assert.ok(first && second, 'the first two catalog rows both accept taps');
    assert.deepEqual([first.h, second.y - first.y, second.h], [16, 16, 16],
      'row hit areas cover consecutive 16-pixel rows at 1×');
  });

  function compare(actual, expected, message) {
    const differences = Object.keys(expected).filter((key) => JSON.stringify(actual[key]) !== JSON.stringify(expected[key]));
    assert.equal(differences.length, 0, message + ': ' + differences[0]);
  }

  for (const [section, field, description] of [
    ['frames', 'labels', 'text alignment and fitted areas'],
    ['frames', 'baselines', 'text baselines and vertical spacing'],
    ['frames', 'controls', 'control and overlay bounds'],
    ['frames', 'hits', 'input rectangles and available actions'],
    ['notes', null, 'narrow Markdown wrapping, height and link rectangles'],
  ]) {
    test(`${description} stay fixed while the UI font is pending, ready or failed`, async () => {
      const [ready, failed] = await captures;
      const sample = (state) => Object.fromEntries(Object.entries(state[section])
        .map(([name, values]) => [name, field ? values[field] : values]));
      const expected = sample(ready.settled);
      compare(sample(ready.pending), sample(failed.pending), 'Pending geometry agrees across font requests');
      compare(sample(failed.pending), sample(failed.settled), 'Font rejection preserves pending geometry');
      compare(sample(failed.settled), expected, 'Loaded and fallback geometry agree');
    });
  }
}
