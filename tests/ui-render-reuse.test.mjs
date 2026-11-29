import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { openBrowser, until } from './ui-baseline-browser.mjs';

const chromium = process.env.CHROMIUM || 'chromium';
const baseline = JSON.parse(await readFile(new URL('../docs/audit/ui-refactor-before/evidence.json', import.meta.url)));
const noSetup = () => ({ sizeWrites: 0, transforms: 0, patterns: 0 });

async function openMeasuredBrowser(t) {
  let version;
  try {
    version = execFileSync(chromium, ['--version'], { encoding: 'utf8' }).trim();
  } catch (error) {
    if (process.env.CHROMIUM || error.code !== 'ENOENT') throw error;
    t.skip('Chromium is required for the Canvas render measurements');
    return;
  }
  const browser = await openBrowser(t, chromium);
  await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${() => {
    if (self !== top || location.pathname !== '/') return;
    const theme = new URLSearchParams(location.search).get('auditTheme');
    if (theme) localStorage.setItem('milk-fumo-theme', theme);
    const audit = window.renderAudit = { samples: [], labels: [], videoRect: null, sizeWrites: 0 };
    const screen = () => document.getElementById('screen');

    document.addEventListener('DOMContentLoaded', async () => {
      const { Paint } = await import('/js/paint.js');
      const drawText = Paint.prototype.text;
      Paint.prototype.text = function (font, x, y, label, ...rest) {
        if (this.ctx.canvas === screen()) {
          audit.labels.push({ label, x: (x + 1) * this.dpr / devicePixelRatio, y: (y + 2) * this.dpr / devicePixelRatio });
        }
        return drawText.call(this, font, x, y, label, ...rest);
      };
      audit.installed = true;
      dispatchEvent(new Event('resize'));
    });

    for (const key of ['width', 'height']) {
      const descriptor = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, key);
      Object.defineProperty(HTMLCanvasElement.prototype, key, {
        ...descriptor,
        set(value) {
          if (this === screen()) {
            audit.sizeWrites++;
            if (audit.frame) audit.frame.sizeWrites++;
          }
          return descriptor.set.call(this, value);
        },
      });
    }
    const context = CanvasRenderingContext2D.prototype;
    for (const [method, counter] of Object.entries({ setTransform: 'transforms', resetTransform: 'transforms', createPattern: 'patterns' })) {
      const original = context[method];
      context[method] = function (...args) {
        if (audit.frame && this.canvas === screen()) audit.frame[counter]++;
        return original.apply(this, args);
      };
    }
    const drawImage = context.drawImage;
    context.drawImage = function (source, ...args) {
      if (source instanceof HTMLVideoElement && this.canvas === screen()) {
        audit.video = source;
        audit.videoRect = args;
      }
      return drawImage.call(this, source, ...args);
    };
    const raf = window.requestAnimationFrame;
    window.requestAnimationFrame = (callback) => raf((time) => {
      audit.labels = [];
      audit.videoRect = null;
      audit.frame = { started: performance.now(), sizeWrites: 0, transforms: 0, patterns: 0 };
      callback(time);
      const { started, ...counts } = audit.frame;
      if (audit.record) audit.samples.push({ ms: performance.now() - started, ...counts });
      audit.frame = null;
    });
  }})()` });
  return { ...browser, version };
}

async function shift(browser, code) {
  for (const type of ['rawKeyDown', 'keyUp']) {
    await browser.send('Input.dispatchKeyEvent', { type, code, modifiers: 8 });
  }
}

async function tap(browser, text) {
  const point = await until(() => browser.evaluate((label) => {
    const { labels } = window.renderAudit;
    return labels.find((item) => item.label === label);
  }, text), 'Canvas did not paint the control ' + text);
  await browser.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: point.x, y: point.y }] });
  await browser.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function measure(browser, frames, animated = false) {
  const samples = await browser.evaluate(async (frames, animated) => {
    const audit = window.renderAudit;
    const video = audit.video;
    if (animated) {
      video.currentTime = 0;
      video.muted = true;
      await video.play();
    }
    audit.samples = [];
    audit.record = true;
    try {
      for (let i = 0; i < frames; i++) {
        if (!animated) dispatchEvent(new Event('resize'));
        await new Promise((ready) => {
          const before = audit.samples.length;
          const wait = () => setTimeout(() => {
            if (audit.samples.length > before) ready();
            else wait();
          }, 5);
          wait();
        });
      }
      return audit.samples.slice(0, frames);
    } finally {
      audit.record = false;
      if (animated) video.pause();
    }
  }, frames, animated);
  assert.equal(samples.length, frames);
  const times = samples.map(({ ms }) => ms).sort((a, b) => a - b);
  const counts = Object.fromEntries(Object.keys(noSetup())
    .map((name) => [name, samples.reduce((total, sample) => total + sample[name], 0)]));
  return { frames, medianMs: times[Math.floor(frames / 2)], totalMs: times.reduce((a, b) => a + b), ...counts };
}

function operations({ sizeWrites, transforms, patterns }) {
  return { sizeWrites, transforms, patterns };
}

async function geometry(browser) {
  return browser.evaluate(async () => {
    const { view } = await import('/js/view.js');
    const canvas = document.querySelector('#screen');
    const iframe = document.querySelector('iframe');
    const { width, height } = canvas;
    const ctx = canvas.getContext('2d');
    const rect = (element) => {
      if (!element) return null;
      const { left, top, right, bottom } = element.getBoundingClientRect();
      return [left, top, right, bottom];
    };
    return {
      ui: view.ui, dpr: devicePixelRatio, viewDpr: view.dpr,
      viewport: [innerWidth, innerHeight], buffer: [width, height], canvas: rect(canvas),
      iframe: rect(iframe), sameFrame: iframe && iframe === window.measuredFrame,
      full: Boolean(document.fullscreenElement), video: window.renderAudit.videoRect,
      corner: Array.from(ctx.getImageData(width - 1, height - 1, 1, 1).data),
      swatch: Array.from(ctx.getImageData(4, 4, 48, 12).data),
      sizeWrites: window.renderAudit.sizeWrites,
    };
  });
}

function staysOnDeviceEdges(state) {
  assert.equal(state.viewDpr, state.dpr, 'the view uses the current DPR');
  assert.deepEqual(state.canvas.map((edge) => Math.round(edge * state.dpr)), [0, 0, ...state.buffer],
    'the Canvas CSS and buffer edges meet on the same device pixels');
  assert.equal(state.corner[3], 255, 'the final device pixel is painted');
}

for (const scene of ['tiles', 'video']) {
  test(`Desktop ${scene} redraws reuse Canvas setup and resources in both themes`, { timeout: 30000 }, async (t) => {
    const browser = await openMeasuredBrowser(t);
    if (!browser) return;

    const actual = {};
    for (const theme of ['default', 'win-55']) {
      const name = `${theme}-desktop-1.5-${scene}`;
      const before = baseline.records[name];
      const animated = scene === 'video';
      const path = animated ? '/?open=video/teaser.webm&' : '/?';
      await browser.open(path + 'auditTheme=' + theme, ...before.viewport, before.dpr);
      await until(() => browser.evaluate(() => window.renderAudit?.installed), 'Canvas instrumentation was not installed');
      for (const ui of [1, 1.5]) {
        await shift(browser, 'KeyS');
        await until(async () => (await geometry(browser)).ui === ui, 'Shift+S did not set scale to ' + ui);
      }
      await until(() => browser.evaluate((animated) => {
        const { video, videoRect, labels } = window.renderAudit;
        if (animated) return video?.videoWidth > 0 && videoRect;
        const text = labels.map(({ label }) => label);
        return text.includes('2020-01-01') && text.filter((label) => label === 'done').length >= 2;
      }, animated), 'The audited scene was not ready');

      const beforeRedraw = await geometry(browser);
      const after = await measure(browser, before.timing.frames, animated);
      const afterRedraw = await geometry(browser);
      staysOnDeviceEdges(afterRedraw);
      assert.deepEqual(afterRedraw.buffer, before.canvas);
      assert.deepEqual(afterRedraw.canvas, before.canvasRect);
      assert.deepEqual(afterRedraw.corner, beforeRedraw.corner, 'redraws preserve the corner color');
      if (animated) {
        assert.ok(afterRedraw.video.every(Number.isInteger), 'the playing video stays on device-pixel edges');
        assert.deepEqual(afterRedraw.video, beforeRedraw.video, 'redraws preserve the video destination');
      }
      t.diagnostic(JSON.stringify({
        scene: name, ui: before.ui, dpr: before.dpr, viewport: before.viewport,
        before: { browser: baseline.browser, node: baseline.node, platform: baseline.platform, arch: baseline.arch, ...before.timing },
        after: { browser: browser.version, node: process.version, platform: process.platform, arch: process.arch, ...after },
      }));
      actual[theme] = operations(after);
    }
    assert.deepEqual(actual, { default: noSetup(), 'win-55': noSetup() },
      'steady-state Canvas size writes, transform calls and pattern creations');
  });
}

test('Desktop redraws on repeated DPR-only changes and reuses the resized Canvas', { timeout: 30000 }, async (t) => {
  const browser = await openMeasuredBrowser(t);
  if (!browser) return;
  await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${() => {
    const queries = window.resolutionQueries = new Map();
    const matchMedia = window.matchMedia.bind(window);
    window.matchMedia = (query) => {
      const result = matchMedia(query);
      if (result.media.includes('resolution')) {
        queries.set(result, result.matches);
        result.addEventListener('change', (event) => queries.set(result, event.matches));
      }
      return result;
    };
    window.viewportResizeEvents = 0;
    addEventListener('resize', () => { window.viewportResizeEvents++; });
  }})()` });

  const viewport = [1121, 721];
  await browser.open('/?auditTheme=default', ...viewport, 2);
  await until(() => browser.evaluate(() => {
    const labels = window.renderAudit.labels.map(({ label }) => label);
    return labels.includes('2020-01-01') && labels.filter((label) => label === 'done').length >= 2;
  }), 'The static Desktop scene did not finish loading');
  const before = await geometry(browser);
  assert.equal(before.viewDpr, 2);
  assert.deepEqual(before.buffer, [2242, 1442]);

  for (const [dpr, buffer] of [[1.5, [1682, 1082]], [1.75, [1962, 1262]]]) {
    await browser.evaluate(() => { window.viewportResizeEvents = 0; });
    await browser.resize(...viewport, dpr, false);
    await browser.evaluate(() => {
      // CDP changes the real query matches without delivering change events.
      for (const [query, previous] of [...window.resolutionQueries]) {
        const { media, matches } = query;
        if (matches !== previous) query.dispatchEvent(new MediaQueryListEvent('change', { media, matches }));
      }
    });

    let state;
    try {
      await until(async () => {
        state = await geometry(browser);
        return state.viewDpr === dpr;
      }, 'The app did not redraw after a DPR-only change to ' + dpr);
    } finally {
      assert.equal(await browser.evaluate(() => window.viewportResizeEvents), 0,
        'the fixed viewport did not emit a resize event');
      t.diagnostic(JSON.stringify({ browserDpr: state?.dpr, viewDpr: state?.viewDpr, buffer: state?.buffer }));
    }
    assert.deepEqual(state.viewport, viewport, 'the CSS viewport stays fixed');
    assert.equal(state.dpr, dpr, 'CDP changes the browser DPR');
    assert.deepEqual(state.buffer, buffer, 'the app redraws at the new physical size');
    staysOnDeviceEdges(state);
    assert.deepEqual(operations(await measure(browser, 3)), noSetup(),
      'later redraws reuse the setup and resources for the new DPR');
  }
});

test('Pocket redraws update theme and geometry before reusing resources at the new settings', { timeout: 30000 }, async (t) => {
  const browser = await openMeasuredBrowser(t);
  if (!browser) return;
  await browser.open('/?open=games/plug-run.exe&auditTheme=default', 360, 640, 1.5, true);
  await until(() => browser.evaluate(() => {
    const iframe = document.querySelector('iframe');
    return window.renderAudit.installed && iframe?.contentWindow.location.pathname.startsWith('/content/')
      && iframe.getBoundingClientRect().width > 0;
  }), 'Pocket game did not load');
  await browser.evaluate(() => { window.measuredFrame = document.querySelector('iframe'); });

  const actual = {};
  async function steady(label) {
    actual[label] = operations(await measure(browser, 3));
    const state = await geometry(browser);
    staysOnDeviceEdges(state);
    assert.ok(state.sameFrame, label + ' keeps the running iframe');
    if (state.full) assert.deepEqual(state.iframe, state.canvas, label + ' keeps iframe and Canvas aligned in Full');
    return state;
  }

  const initial = await steady('initial Default');
  await tap(browser, 'Theme: Default');
  await until(() => browser.evaluate(() => window.renderAudit.labels.some(({ label }) => label === 'Theme: Win-55')),
    'Touch did not select Win-55');
  const rethemed = await steady('Win-55');
  assert.notDeepEqual(rethemed.swatch, initial.swatch, 'the painted theme updates');
  assert.deepEqual(rethemed.buffer, initial.buffer, 'theme switching keeps the physical buffer');

  await tap(browser, 'Theme: Win-55');
  await until(() => browser.evaluate(() => window.renderAudit.labels.some(({ label }) => label === 'Theme: Default')),
    'Touch did not return to Default');
  const restored = await steady('restored Default');
  assert.deepEqual(restored.swatch, initial.swatch, 'the original theme pixels return');

  await tap(browser, 'Full');
  await until(async () => (await geometry(browser)).full, 'Touch did not enter native Full');
  const portrait = await steady('portrait Full');
  assert.deepEqual(portrait.buffer, [540, 960]);

  await browser.resize(640, 360, 1.5, true);
  await until(async () => (await geometry(browser)).buffer[0] === 960, 'Rotation did not resize the Canvas');
  const landscape = await steady('landscape Full');
  assert.deepEqual(landscape.buffer, [960, 540]);

  await browser.resize(768, 432, 1.25, true);
  await until(async () => (await geometry(browser)).viewDpr === 1.25, 'The view did not update for the fractional DPR');
  const dpr = await steady('fractional DPR Full');
  assert.deepEqual(dpr.buffer, landscape.buffer, 'the viewport and DPR change keeps the same buffer dimensions');
  assert.notDeepEqual(dpr.canvas, landscape.canvas, 'the CSS geometry updates when DPR changes without a buffer resize');

  await browser.evaluate(() => document.exitFullscreen());
  await until(async () => !(await geometry(browser)).full, 'Full did not exit');
  const regular = await steady('restored tile');
  assert.ok(regular.iframe[0] > regular.canvas[0] && regular.iframe[2] < regular.canvas[2],
    'exiting Full restores the iframe to its tile');
  await tap(browser, 'Full');
  await until(async () => (await geometry(browser)).full, 'Touch in the resized layout did not enter Full');
  await steady('reentered Full');

  actual['theme transition writes'] = rethemed.sizeWrites - initial.sizeWrites;
  actual['DPR transition writes'] = dpr.sizeWrites - landscape.sizeWrites;
  const expected = Object.fromEntries(Object.keys(actual).map((label) => [label, noSetup()]));
  expected['theme transition writes'] = 0;
  expected['DPR transition writes'] = 0;
  assert.deepEqual(actual, expected,
    'Pocket reuses the unchanged buffer during transitions and the Canvas setup and resources after them');
});
