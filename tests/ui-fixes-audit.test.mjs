import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { openBrowser, until } from './ui-baseline-browser.mjs';

const chromium = process.env.CHROMIUM || 'chromium';
const output = process.env.UI_FIXES_OUTPUT;
const baseline = process.env.UI_FIXES_BASELINE;
const themes = ['default', 'win-55'];
const scales = [1, 1.5, 2];
const desktop = [1761, 901, 1.25];
const pocket = [['portrait', 393, 852, 2.625], ['landscape', 852, 393, 2.625]];
const video = '/?open=video/teaser.webm';
const catalog = '/?open=audit-catalog/';
const fileKinds = ['Up', 'Fd', 'Ap', 'Sn', 'Im', 'Vi', 'Tx', 'Fi'];

function versionOf(t) {
  try {
    return execFileSync(chromium, ['--version'], { encoding: 'utf8' }).trim();
  } catch (error) {
    if (output || baseline || process.env.CHROMIUM || error.code !== 'ENOENT') throw error;
    t.skip('Chromium is required for the visual audit');
  }
}

async function evidence(browser, records, name, data, selector) {
  records[name] = data;
  if (!output) return;

  const png = selector
    ? await browser.evaluate((selector) => document.querySelector(selector).toDataURL().split(',')[1], selector)
    : (await browser.send('Page.captureScreenshot', { format: 'png' })).data;
  const bytes = Buffer.from(png, 'base64');
  if (selector) assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], data.canvas, name);
  await writeFile(join(output, name + '.png'), bytes);
}

async function frame(browser) {
  return browser.evaluate(async () => {
    const { theme } = await import('/js/theme.js');
    const { view } = await import('/js/view.js');
    const canvas = document.querySelector('#screen');
    return {
      theme, ui: view.ui, dpr: devicePixelRatio, viewport: [innerWidth, innerHeight],
      canvas: [canvas.width, canvas.height],
      controls: [...document.querySelectorAll('#canvas-controls [aria-label]')].map((node) => ({
        label: node.getAttribute('aria-label'), pressed: node.getAttribute('aria-pressed'),
        current: node.getAttribute('aria-current'), selected: node.getAttribute('aria-selected'),
      })),
      labels: window.auditLabels?.get(canvas) || [],
    };
  });
}

async function expectFrame(browser, check, reason) {
  return until(async () => {
    const state = await frame(browser);
    return check(state) && state;
  }, reason);
}

async function key(browser, code, value, modifiers = 8) {
  for (const type of ['rawKeyDown', 'keyUp']) {
    await browser.send('Input.dispatchKeyEvent', { type, code, key: value, modifiers });
  }
}

async function activate(browser, label, mobile) {
  const point = await until(() => browser.evaluate((label) => {
    const control = [...document.querySelectorAll('#canvas-controls [aria-label]')]
      .find((node) => new RegExp(label).test(node.getAttribute('aria-label')));
    if (!control) return;
    const { x, y, width, height } = control.getBoundingClientRect();
    if (width && height) return { x: x + width / 2, y: y + height / 2 };
  }, label.source), 'No visible control named ' + label);

  if (mobile) {
    await browser.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
    await browser.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else {
    for (const type of ['mousePressed', 'mouseReleased']) {
      await browser.send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
    }
  }
}

async function observeText(browser, modules) {
  await browser.evaluate(async (modules) => {
    const { win55FontReady } = await import(modules + '/font.js');
    const { Paint } = await import(modules + '/paint.js');
    await win55FontReady;
    const text = Paint.prototype.text;
    const frames = new WeakMap();
    const canvases = window.auditLabels = new WeakMap();
    Paint.prototype.text = function (font, x, y, label, ...args) {
      if (!frames.has(this)) {
        const labels = [];
        frames.set(this, labels);
        canvases.set(this.ctx.canvas, labels);
      }
      frames.get(this).push(label);
      return text.call(this, font, x, y, label, ...args);
    };
  }, modules);
}

async function openApp(browser, path, theme, viewport, mobile = false) {
  const { identifier } = await browser.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(${(theme, catalog) => {
      if (self !== top || location.pathname !== '/') return;
      localStorage.setItem('milk-fumo-theme', theme);
      if (location.pathname + location.search !== catalog) return;
      const listing = ['folder', 'demo.exe', 'audio.mp3', 'image.png', 'video.webm', 'note.md', 'file.bin']
        .map((name) => ({ name, size: 42, mtime: '2020-01-01',
          type: ['folder', 'demo.exe'].includes(name) ? 'directory' : 'file' }));
      const original = window.fetch;
      window.fetch = (url, ...args) => {
        if (url === '/content/') return Promise.resolve(Response.json([{ name: 'audit-catalog', type: 'directory', mtime: '2020-01-01' }]));
        if (url === '/content/audit-catalog/') return Promise.resolve(Response.json(listing));
        return original(url, ...args);
      };
    }})(${JSON.stringify(theme)}, ${JSON.stringify(catalog)})`,
  });
  try {
    await browser.open(path, ...viewport, mobile);
  } finally {
    await browser.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  }
  await observeText(browser, '/js');
  await browser.evaluate(() => {
    document.querySelector('#screen').focus();
    dispatchEvent(new Event('resize'));
  });
  await expectFrame(browser, (state) => state.theme === theme && state.labels.length, theme + ' did not paint');
}

async function desktopScale(browser, scale) {
  let state = await frame(browser);
  for (let i = 0; i < scales.length && state.ui !== scale; i++) {
    const previous = state.ui;
    await key(browser, 'KeyS', 'S');
    state = await expectFrame(browser, ({ ui }) => ui !== previous, 'Shift+S did not change scale');
  }
  assert.equal(state.ui, scale);
  assert.equal(state.dpr, desktop[2]);
}

function pressed(state, label, value) {
  return state.controls.some((control) => control.label === label && control.pressed === (value === null ? null : String(value)));
}

async function player(browser, snap, prefix, theme, viewport, mobile, scale) {
  await openApp(browser, video, theme, viewport, mobile);
  if (!mobile) await desktopScale(browser, scale);
  await activate(browser, /^Stop$/, mobile);
  await expectFrame(browser, (state) => pressed(state, 'Play', null) && pressed(state, 'Mute', false),
    'Stopped player should expose a momentary Play button and a released Mute toggle');
  await snap(prefix + '-player-off', await frame(browser));

  await activate(browser, /^Mute$/, mobile);
  if (!mobile) await activate(browser, /^Loop$/, false);
  await activate(browser, /^Play$/, mobile);
  const active = await expectFrame(browser, (state) => pressed(state, 'Pause', null) &&
    pressed(state, 'Mute', true) && (mobile || pressed(state, 'Loop', true)), 'Pause should be momentary while the active player toggles stay pressed');
  await snap(prefix + '-player-on', active);
}

async function markers(browser, snap, prefix, theme, viewport, mobile, scale) {
  await openApp(browser, catalog, theme, viewport, mobile);
  if (!mobile) await desktopScale(browser, scale);
  const allKinds = ({ labels }) => fileKinds.every((kind) => labels.includes(kind));
  const initial = await expectFrame(browser, (state) => allKinds(state) &&
    state.controls.some(({ label, current }) => label === 'Parent folder' && current === 'true'),
  'Catalog did not paint all eight file kinds with Parent folder selected');
  await snap(prefix + '-catalog-parent-selected', initial);
  await activate(browser, /^audio\.mp3$/, mobile);
  const selected = await expectFrame(browser, (state) => allKinds(state) &&
    state.controls.some(({ label, current }) => label === 'audio.mp3' && current === 'true'),
  'Catalog did not select the audio file');
  await snap(prefix + '-catalog-audio-selected', selected);
}

async function stand(browser, snap, theme) {
  for (const [page, stages] of [
    ['design-system', [
      ['note', '[data-demo=note] canvas', ['Every block of a note', 'done', '^ v', 'Scroll']],
      ['loadbars', '[data-demo=loadbars] canvas', ['load', 'done', 'errr']],
      ['pmc-states', '[data-demo=pmc-states] canvas', ['Fd', 'SUB-DIR', 'done']],
      ['bars-resize', '[data-demo=bars-resize] canvas', ['Resize']],
    ]],
    ['pocket-design-system', [
      ['catalog', '#s-pmc .stage:nth-of-type(1) canvas', ['Name', 'Fd', 'apps/', 'readme.md', 'done', 'Tap a row, tap it again to open.']],
    ]],
  ]) {
    await browser.open('/docs/' + page + '/?net=fast&theme=' + theme + '&ui=1.5', ...desktop);
    await observeText(browser, '/site/js');
    await browser.evaluate((selectors) => {
      for (const selector of selectors) document.querySelector(selector).dispatchEvent(new PointerEvent('pointerup'));
    }, stages.map(([, selector]) => selector));
    for (const [stage, selector, required] of stages) {
      let data;
      try {
        await until(async () => {
          data = await browser.evaluate((selector) => {
            const target = document.querySelector(selector);
            const labels = window.auditLabels.get(target);
            return { canvas: [target.width, target.height], labels: labels || [] };
          }, selector);
          const { labels } = data;
          return required.every((label) => labels.includes(label))
            && (stage !== 'note' || labels[labels.indexOf('Scroll') - 1] === '^ v');
        }, 'Design-system stage did not paint ' + required.join(', ') + ': ' + selector);
      } catch (error) {
        throw new Error(error.message + '. Last frame: ' + JSON.stringify(data?.labels), { cause: error });
      }
      await snap(theme + '-' + page + '-' + stage, { theme, selector, ...data }, selector);
    }
  }
}

async function footers(browser, snap, prefix, themes) {
  await browser.open('/', ...desktop);
  const frames = [];
  for (const theme of themes) {
    for (const scale of scales) {
      const data = await browser.evaluate(async (theme, scale) => {
        const { C, setTheme } = await import('/js/theme.js');
        const { win55FontReady } = await import('/js/font.js');
        const { Paint } = await import('/js/paint.js');
        const { footBar, loadBar, LOAD_W, LOAD_H } = await import('/js/widgets.js');
        const { view } = await import('/js/view.js');
        await win55FontReady;
        setTheme(theme);
        view.ui = scale;
        const canvas = document.createElement('canvas');
        canvas.id = 'footer-audit';
        canvas.width = Math.ceil(400 * scale);
        canvas.height = Math.ceil(66 * scale);
        canvas.hidden = true;
        document.getElementById(canvas.id)?.remove();
        document.body.prepend(canvas);
        const ctx = canvas.getContext('2d');
        const paint = new Paint(ctx, scale);
        ctx.fillStyle = C.inset;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        const states = [{ state: 'load', share: 0.5 }, { state: 'done', share: 1 }, { state: 'errr', share: 0 }];
        const compact = states.map((load, i) => {
          const y = 4 + i * 20;
          footBar(paint, { x: 4, y, w: 326, h: 14 }, 'index.html', load, true);
          loadBar(paint, 347, y, load);
          const left = Math.round(347 * scale), top = Math.round(y * scale);
          const width = Math.round((347 + LOAD_W) * scale) - left;
          const height = Math.round((y + LOAD_H) * scale) - top;
          return btoa(String.fromCharCode(...ctx.getImageData(left, top, width, height).data));
        });
        return { theme, ui: scale, dpr: devicePixelRatio, canvas: [canvas.width, canvas.height], compact };
      }, theme, scale);
      const { compact, ...metadata } = data;
      const hashes = compact.map((rgba) => createHash('sha256').update(Buffer.from(rgba, 'base64')).digest('hex'));
      frames.push(hashes);
      await snap(prefix + theme + '-footer-' + scale + 'x', { ...metadata, states: ['load', 'done', 'errr'], hashes }, '#footer-audit');
    }
  }
  return frames;
}

test('captures the fixed interface at Desktop scales and in both Pocket orientations', { timeout: 120000 }, async (t) => {
  const version = versionOf(t);
  if (!version) return;
  if (output) await mkdir(output, { recursive: true });
  const browser = await openBrowser(t, chromium);
  const records = {};
  const snap = (name, data, selector) => evidence(browser, records, name, data, selector);

  for (const theme of themes) {
    for (const scale of scales) {
      const prefix = theme + '-desktop-' + scale + 'x';
      await openApp(browser, '/?open=about.md', theme, desktop);
      await desktopScale(browser, scale);
      const note = await expectFrame(browser, ({ labels }) =>
        ['X', 'M', '^ v', 'Scroll', 'Scale', 'done'].every((label) => labels.includes(label)),
      'Desktop note did not paint its title, Scroll hint, Scale and footer');
      await snap(prefix + '-note', note);
      await key(browser, 'KeyQ', 'Q');
      await snap(prefix + '-message', await expectFrame(browser, (state) =>
        state.labels.includes('The last tile cannot be closed.'), 'Desktop command bar did not display the message'));
      await player(browser, snap, prefix, theme, desktop, false, scale);
      if (theme === 'win-55') await markers(browser, snap, prefix, theme, desktop, false, scale);
    }
    for (const [orientation, ...viewport] of pocket) {
      const prefix = theme + '-pocket-' + orientation;
      await player(browser, snap, prefix, theme, viewport, true);
      await activate(browser, /^Open ppmc$/, true);
      await snap(prefix + '-tabs', await expectFrame(browser, (state) =>
        state.controls.some(({ label, selected }) => label === 'ppmc' && selected === 'true'),
      'Pocket did not open ppmc as a tab'));
      await activate(browser, /^video$/, true);
      await expectFrame(browser, (state) =>
        state.controls.some(({ label, selected }) => /^video$/i.test(label) && selected === 'true'),
      'Pocket did not return to the video tab');
      if (theme === 'win-55') await markers(browser, snap, prefix, theme, viewport, true);
    }
    await stand(browser, snap, theme);
  }
  const current = await footers(browser, snap, '', themes);
  if (baseline) {
    const servedRoot = pathToFileURL(resolve(baseline) + sep);
    const original = await openBrowser(t, chromium, process.env, servedRoot);
    const originalSnap = (name, data, selector) => evidence(original, records, name, data, selector);
    const before = await footers(original, originalSnap, 'before-', ['default']);
    assert.deepEqual(current.slice(0, scales.length), before, 'Compact Default indicator pixels match the pre-fix checkout');
  }
  if (output) {
    await writeFile(join(output, 'evidence.json'), JSON.stringify({ browser: version, node: process.version, records }, null, 2) + '\n');
  }
  t.diagnostic('Recorded ' + Object.keys(records).length + ' UI scenes on ' + version);
});
