import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { openBrowser, until } from './ui-baseline-browser.mjs';

const chromium = process.env.CHROMIUM || 'chromium';
const destination = process.env.UI_SUPPLEMENT_OUTPUT;
const appCanvas = '#screen';
const themes = ['default', 'win-55'];

async function openApp(browser, path, viewport, dpr, pocket, theme) {
  await browser.open('/?auditTheme=' + theme + (path ? '&open=' + path : ''), ...viewport, dpr, pocket);
  await trackLabels(browser, '/js/paint.js', appCanvas);
}

async function trackLabels(browser, paintPath, selector) {
  await browser.evaluate(async (paintPath, selector) => {
    const { Paint } = await import(paintPath);
    const { win55FontReady } = await import(new URL('font.js', location.origin + paintPath).pathname);
    await win55FontReady;
    const target = document.querySelector(selector);
    const text = Paint.prototype.text;
    let frame;
    Paint.prototype.text = function (font, x, y, label, ...rest) {
      if (this.ctx.canvas === target) {
        if (frame !== this) {
          frame = this;
          window.sceneLabels = [];
          window.sceneUi = this.dpr;
        }
        const scale = this.dpr / devicePixelRatio;
        const { left, top } = target.getBoundingClientRect();
        window.sceneLabels.push({ label, x: left + (x + 1) * scale, y: top + (y + 2) * scale });
      }
      return text.call(this, font, x, y, label, ...rest);
    };
    if (target.id === 'screen') dispatchEvent(new Event('resize'));
    else target.dispatchEvent(new PointerEvent('pointerup'));
  }, paintPath, selector);
}

function readApp(browser) {
  return browser.evaluate(async () => {
    const { view } = await import('/js/view.js');
    const { theme } = await import('/js/theme.js');
    const { T } = await import('/js/texts.js');
    const canvas = document.querySelector('#screen');
    const media = document.querySelector('video, iframe');
    const rect = (element) => {
      if (!element) return null;
      const { left, top, right, bottom } = element.getBoundingClientRect();
      return [left, top, right, bottom];
    };
    const loaded = media instanceof HTMLVideoElement ? !!media.videoWidth
      : media?.contentWindow.location.pathname.startsWith('/content/') && media.contentDocument.readyState === 'complete';
    const labels = window.sceneLabels?.map(({ label }) => label) || [];
    return {
      theme, mode: matchMedia('(pointer: coarse)').matches ? 'Pocket' : 'Desktop', ui: view.ui, dpr: devicePixelRatio,
      viewport: [innerWidth, innerHeight], canvas: [canvas.width, canvas.height], canvasRect: rect(canvas),
      path: new URLSearchParams(location.search).get('open'), labels,
      media: {
        // The iframe's document may complete before the shell removes its loading strip and places it again.
        ready: Boolean(loaded) && !labels.includes(T.appLoading),
        rect: rect(media), source: media?.currentSrc ?? media?.getAttribute('src'),
      },
      nativeFull: !!document.fullscreenElement, cssFullHistory: !!history.state?.pocketFull,
    };
  });
}

function waitApp(browser, check, reason) {
  return until(async () => {
    const scene = await readApp(browser);
    return check(scene) && scene;
  }, reason);
}

async function tap(browser, label) {
  const { x, y } = await until(() => browser.evaluate((label) =>
    window.sceneLabels?.find((item) => item.label === label), label), 'Canvas did not paint ' + label);
  await browser.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await browser.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function save(browser, records, name, scene, state, selector) {
  assert.equal(scene.theme, name.startsWith('default-') ? 'default' : 'win-55');
  const { labels, ...metadata } = scene;
  records[name] = { ...metadata, state };
  if (!destination) return;
  const options = { format: 'png' };
  if (selector) {
    options.clip = await browser.evaluate((selector) => {
      const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect();
      return { x: x + scrollX, y: y + scrollY, width, height, scale: 1 };
    }, selector);
    options.captureBeyondViewport = true;
  }
  const shot = await browser.send('Page.captureScreenshot', options);
  await writeFile(join(destination, name + '.png'), Buffer.from(shot.data, 'base64'));
}

async function desktop(browser, records, theme) {
  for (const [dpr, viewport] of [[1, [1921, 1081]], [1.25, [1537, 865]]]) {
    await openApp(browser, '', viewport, dpr, false, theme);
    for (const scale of [2, 1, 1.5]) {
      if (scale !== 2) {
        for (const type of ['rawKeyDown', 'keyUp']) {
          await browser.send('Input.dispatchKeyEvent', { type, code: 'KeyS', modifiers: 8 });
        }
      }
      const scene = await waitApp(browser, ({ ui, labels }) => ui === scale &&
        labels.includes('2020-01-01') && labels.includes('done'), 'Desktop startup catalog did not settle at UI ' + scale);
      assert.equal(scene.dpr, dpr);
      assert.deepEqual(scene.viewport, viewport);
      assert.deepEqual(scene.canvas, viewport.map((edge) => Math.round(edge * dpr)));
      await save(browser, records, theme + '-desktop-' + scale + '-dpr-' + dpr, scene, 'Startup tiles');
    }
  }
}

async function catalog(browser, records, theme) {
  await openApp(browser, 'music/ambient/', [240, 320], 1, true, theme);
  const settled = ({ labels }) => labels.includes('/music/ambient/') && labels.includes('done');
  const portrait = await waitApp(browser, settled, 'Minimum Pocket catalog did not load its folder');
  assert.deepEqual(portrait.canvas, [240, 320]);
  assert.equal(portrait.ui, 1);
  await save(browser, records, theme + '-pocket-catalog-minimum-portrait', portrait, 'Nested folder');
  await browser.resize(320, 240, 1, true);
  const landscape = await waitApp(browser, (scene) => settled(scene) && scene.canvas[0] === 320,
    'Pocket catalog lost its folder when rotated');
  assert.equal(landscape.ui, 1);
  await save(browser, records, theme + '-pocket-catalog-minimum-landscape', landscape, 'Same nested folder after rotation');
  await tap(browser, 'Back');
  const parent = await waitApp(browser, ({ labels }) => labels.includes('/music/') && labels.includes('done'),
    'Catalog Back did not reopen the parent folder');
  assert.equal(parent.path, 'music');
  assert.ok(parent.labels.some((label) => label.startsWith('ambient · ')), 'Back reselects the folder it left');
  await save(browser, records, theme + '-pocket-catalog-minimum-back', parent, 'Parent folder after Back');
}

async function pocketMedia(browser, records, theme, kind, path, fallback = false) {
  await openApp(browser, path, [393, 852], 3, true, theme);
  const regular = await waitApp(browser, ({ media, labels }) => media.ready && labels.includes('Full'),
    'Pocket ' + kind + ' did not load with its Full control');
  await browser.evaluate((fallback) => {
    window.supplementMedia = document.querySelector('video, iframe');
    if (fallback) document.documentElement.requestFullscreen = async () => { throw new TypeError('Fullscreen denied'); };
  }, fallback);
  await tap(browser, 'Full');
  const full = await waitApp(browser, ({ nativeFull, cssFullHistory, media, canvasRect }) =>
    (fallback ? cssFullHistory : nativeFull) && media.rect?.every((edge, i) => edge === canvasRect[i]),
    'Pocket ' + kind + ' did not enter the intended Full mode');
  assert.equal(full.nativeFull, !fallback);
  const mode = fallback ? 'css' : 'native';
  const prefix = theme + '-pocket-' + kind + '-' + mode;
  await save(browser, records, prefix + '-portrait-full', full, 'Portrait ' + mode + ' Full');
  await browser.evaluate((fallback) => fallback ? history.back() : document.exitFullscreen(), fallback);
  let returned;
  try {
    returned = await waitApp(browser, ({ nativeFull, cssFullHistory, media, labels }) =>
      !nativeFull && !cssFullHistory && labels.includes('Full') && media.rect?.every((edge, i) => edge === regular.media.rect[i]),
      'Pocket ' + kind + ' did not restore its portrait tile');
  } catch (error) {
    const observed = await readApp(browser);
    throw new Error(prefix + ': ' + error.message + '\nBefore: ' + JSON.stringify(regular)
      + '\nFull: ' + JSON.stringify(full) + '\nAfter: ' + JSON.stringify(observed), { cause: error });
  }
  assert.equal(returned.media.source, regular.media.source);
  assert.equal(returned.path, regular.path);
  assert.ok(await browser.evaluate(() => window.supplementMedia === document.querySelector('video, iframe')),
    'Exiting Full keeps the same media element');
  await save(browser, records, prefix + '-portrait-return', returned, 'Same portrait tile after exiting Full');
}

async function settledStands(browser, records, theme) {
  for (const [page, mode, selector] of [
    ['design-system', 'Desktop stand', '[data-demo=pmc] canvas'],
    ['pocket-design-system', 'Pocket stand', '#s-pmc canvas'],
  ]) {
    await browser.open('/docs/' + page + '/?theme=' + theme + '&net=fast&ui=1.5', 1121, 721, 2);
    await trackLabels(browser, '/site/js/paint.js', selector);
    const scene = await until(() => browser.evaluate(async (selector) => {
      const labels = window.sceneLabels?.map(({ label }) => label) || [];
      if (!labels.includes('/') || !labels.includes('readme.md') || !labels.includes('done')) return;
      const { theme } = await import('/site/js/theme.js');
      const canvas = document.querySelector(selector);
      const { x, y, width, height } = canvas.getBoundingClientRect();
      return {
        theme, ui: window.sceneUi, dpr: devicePixelRatio, viewport: [innerWidth, innerHeight],
        canvas: [canvas.width, canvas.height], canvasRect: [x, y, x + width, y + height], selector,
      };
    }, selector), mode + ' did not paint the populated root catalog');
    assert.equal(scene.ui, page === 'design-system' ? 1.5 : 4);
    await save(browser, records, theme + '-' + page + '-settled-catalog', { ...scene, mode }, 'Loaded root catalog', selector);
  }
}

test('records additional real-entry and settled design-system scenes', { timeout: 120000 }, async (t) => {
  let version;
  try {
    version = execFileSync(chromium, ['--version'], { encoding: 'utf8' }).trim();
  } catch (error) {
    if (process.env.CHROMIUM || error.code !== 'ENOENT') throw error;
    t.skip('Chromium is required for supplementary UI evidence');
    return;
  }
  if (destination) await mkdir(destination, { recursive: true });
  const browser = await openBrowser(t, chromium);
  await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${() => {
    if (self !== top || location.pathname !== '/') return;
    const theme = new URLSearchParams(location.search).get('auditTheme');
    if (theme) localStorage.setItem('milk-fumo-theme', theme);
  }})()` });
  const records = {};
  for (const theme of themes) {
    await desktop(browser, records, theme);
    await catalog(browser, records, theme);
    await pocketMedia(browser, records, theme, 'video', 'video/teaser.webm');
    await pocketMedia(browser, records, theme, 'app', 'games/plug-run.exe');
    await pocketMedia(browser, records, theme, 'video', 'video/teaser.webm', true);
    await settledStands(browser, records, theme);
  }
  const evidence = { browser: version, platform: process.platform, arch: process.arch, node: process.version, records };
  if (destination) await writeFile(join(destination, 'evidence.json'), JSON.stringify(evidence, null, 2) + '\n');
  t.diagnostic(`Recorded ${Object.keys(records).length} supplementary states on ${version}`);
});
