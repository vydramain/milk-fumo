import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { openBrowser, until } from './ui-baseline-browser.mjs';

const chromium = process.env.CHROMIUM || 'chromium';
const themes = ['default', 'win-55'];
const destination = process.env.UI_AUDIT_OUTPUT;
const videoLink = '/?open=video/teaser.webm';
const appLink = '/?open=games/plug-run.exe';
const profiles = [[240, 320, 1, 1], [375, 667, 1.5, 2], [375, 667, 2, 3], [393, 852, 2.625, 4], [430, 932, 3, 5]];

// CSS clip rectangles within the 1121 × 721 Desktop startup scene at UI 1.5×.
const details = {
  'catalog-done-date': { x: 565, y: 637, width: 555, height: 45 },
  'done-keyboard': { x: 385, y: 638, width: 175, height: 43 },
  'title-left-x': { x: 0, y: 0, width: 135, height: 25 },
  'title-right-m': { x: 995, y: 0, width: 126, height: 25 },
  'tile-theme-bottom-bar': { x: 920, y: 673, width: 201, height: 48 },
};

async function instrument(browser) {
  await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${() => {
    if (self !== top || location.pathname !== '/') return;
    const params = new URLSearchParams(location.search);
    const theme = params.get('auditTheme');
    if (!theme) return;
    localStorage.setItem('milk-fumo-theme', theme);
    const audit = window.uiAudit = { samples: [], labels: [], videoRect: null };
    const scope = () => document.getElementById('screen');
    document.addEventListener('DOMContentLoaded', async () => {
      const { Paint } = await import('/js/paint.js');
      const drawText = Paint.prototype.text;
      Paint.prototype.text = function (font, x, y, label, ...rest) {
        if (this.ctx.canvas === scope()) {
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
          if (audit.frame && this === scope()) audit.frame.sizeWrites++;
          return descriptor.set.call(this, value);
        },
      });
    }
    const ctx = CanvasRenderingContext2D.prototype;
    const operations = { setTransform: 'transforms', createPattern: 'patterns' };
    for (const [method, counter] of Object.entries(operations)) {
      const original = ctx[method];
      ctx[method] = function (...args) {
        if (audit.frame && this.canvas === scope()) audit.frame[counter]++;
        return original.apply(this, args);
      };
    }
    const image = ctx.drawImage;
    ctx.drawImage = function (source, ...args) {
      if (source instanceof HTMLVideoElement && this.canvas === scope()) {
        audit.video = source;
        audit.videoRect = args;
      }
      return image.call(this, source, ...args);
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
}

async function scene(browser, path, theme, width, height, dpr, mobile) {
  await browser.open(path + (path.includes('?') ? '&' : '?') + 'auditTheme=' + theme, width, height, dpr, mobile);
  await until(() => browser.evaluate(() => window.uiAudit?.installed), 'Canvas instrumentation not installed');
}

async function key(browser, code) {
  for (const type of ['rawKeyDown', 'keyUp']) {
    await browser.send('Input.dispatchKeyEvent', { type, code, modifiers: 8 });
  }
}

async function tap(browser, label) {
  const point = await until(() => browser.evaluate((text) => window.uiAudit.labels.find((l) => l.label === text), label),
    'Canvas did not paint the control ' + label);
  await browser.send('Input.dispatchTouchEvent', {
    type: 'touchStart', touchPoints: [{ x: point.x, y: point.y }],
  });
  await browser.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function readScene(browser) {
  return browser.evaluate(async () => {
    const { view } = await import('/js/view.js');
    const { theme } = await import('/js/theme.js');
    const canvas = document.querySelector('#screen');
    const frame = document.querySelector('iframe');
    const video = document.querySelector('video') || window.uiAudit.video;
    const rect = (element) => {
      if (!element) return null;
      const { left, top, right, bottom } = element.getBoundingClientRect();
      return [left, top, right, bottom];
    };
    const pocket = matchMedia('(pointer: coarse)').matches;
    const canvasRect = rect(canvas);
    const iframeRect = rect(frame);
    const videoElementRect = rect(video);
    const mediaRect = iframeRect ?? videoElementRect;
    const nativeFull = !!document.fullscreenElement;
    const cssFull = pocket && !nativeFull && !!mediaRect
      && mediaRect.every((edge, index) => edge === canvasRect[index]);
    return {
      theme, mode: pocket ? 'Pocket' : 'Desktop',
      ui: view.ui, dpr: devicePixelRatio, viewport: [innerWidth, innerHeight],
      canvas: [canvas.width, canvas.height], canvasRect,
      corner: Array.from(canvas.getContext('2d').getImageData(canvas.width - 1, canvas.height - 1, 1, 1).data),
      iframe: iframeRect, iframeSource: frame?.getAttribute('src'),
      iframeReady: frame && frame.contentDocument?.readyState === 'complete' && frame.contentWindow.location.pathname.startsWith('/content/'),
      video: videoElementRect,
      videoRect: window.uiAudit.videoRect, videoSize: video && [video.videoWidth, video.videoHeight],
      playback: video && { time: video.currentTime, paused: video.paused, src: video.currentSrc },
      nativeFull, cssFull, pocketFullHistory: !!history.state?.pocketFull, url: location.search,
    };
  });
}

async function capture(browser, records, name, data, selector) {
  if (destination) {
    const options = { format: 'png' };
    if (selector) options.clip = await browser.evaluate((selector) => {
      const canvas = document.querySelector(selector);
      const rect = canvas.getBoundingClientRect();
      return { x: rect.x + scrollX, y: rect.y + scrollY, width: rect.width, height: rect.height, scale: 1 };
    }, selector);
    if (selector) options.captureBeyondViewport = true;
    else if (data.clip) options.clip = { ...data.clip, scale: 1 };
    const screenshot = await browser.send('Page.captureScreenshot', options);
    await writeFile(join(destination, name + '.png'), Buffer.from(screenshot.data, 'base64'));
  }
  records[name] = data;
}

async function measure(browser, animated) {
  const frames = 20;
  const samples = await browser.evaluate(async (frames, animated) => {
    const audit = window.uiAudit;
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
  const counts = Object.fromEntries(['sizeWrites', 'transforms', 'patterns']
    .map((name) => [name, samples.reduce((total, sample) => total + sample[name], 0)]));
  return { frames, medianMs: times[frames / 2], totalMs: times.reduce((a, b) => a + b), ...counts };
}

test('records the app and design-system UI baselines', { timeout: 120000 }, async (t) => {
  let version;
  try {
    version = execFileSync(chromium, ['--version'], { encoding: 'utf8' }).trim();
  } catch (error) {
    if (process.env.CHROMIUM || error.code !== 'ENOENT') throw error;
    t.skip('Chromium is required for the UI baselines');
    return;
  }
  if (destination) await mkdir(destination, { recursive: true });
  const browser = await openBrowser(t, chromium);
  await instrument(browser);
  const records = {};
  const current = () => readScene(browser);
  const wait = (check, reason) => until(async () => {
    const state = await current();
    return check(state) && state;
  }, reason);
  const snap = async (name, state, extra = {}) => {
    assert.equal(state.corner[3], 255, name + ': the bottom-right Canvas device pixel is painted');
    await capture(browser, records, name, { ...state, ...extra });
  };

  for (const theme of themes) {
    for (const scale of [2, 1, 1.5]) {
      for (const link of ['/', videoLink]) {
        await scene(browser, link, theme, 1121, 721, 2, false);
        await wait((state) => state.ui === 2, 'Desktop initial scale is not 2×');
        for (let next = 2; next !== scale; next = next === 2 ? 1 : 1.5) {
          await key(browser, 'KeyS');
          await wait((state) => state.ui === (next === 2 ? 1 : 1.5), 'Shift+S did not change scale');
        }
        const prefix = theme + '-desktop-' + scale;
        if (link === '/') {
          await until(() => browser.evaluate(() => {
            const labels = window.uiAudit.labels.map(({ label }) => label);
            return labels.includes('2020-01-01') && labels.filter((label) => label === 'done').length >= 2;
          }), 'Desktop startup did not paint the catalog date and done statuses');
          const ready = await current();
          assert.equal(ready.theme, theme);
          await snap(prefix + '-tiles', ready, scale === 1.5 ? { timing: await measure(browser, false) } : {});
          if (scale === 1.5) {
            for (const [name, clip] of Object.entries(details)) await snap(theme + '-detail-' + name, ready, { clip });
          }
          await key(browser, 'KeyF');
          await until(() => browser.evaluate(() => window.uiAudit.labels.filter(({ label }) => label === 'X').length === 1),
            'Shift+F did not maximize a Desktop tile');
          await snap(prefix + '-maximized', await current());
        } else {
          const ready = await wait((state) => state.videoSize?.[0] && state.videoRect, 'Desktop video frame did not load');
          const name = prefix + '-video';
          await snap(name, ready);
          if (scale === 1.5) records[name].timing = await measure(browser, true);
          await key(browser, 'KeyF');
          const full = await wait((state) => state.nativeFull && state.videoRect, 'Desktop video did not enter Full');
          assert.deepEqual(full.canvas, [2242, 1442]);
          assert(full.videoRect.every(Number.isInteger));
          await snap(prefix + '-video-full', full);
        }
      }
    }

    for (const [width, height, dpr, scale] of profiles) {
      for (const [kind, link] of [['video', videoLink], ['app', appLink]]) {
        await scene(browser, link, theme, width, height, dpr, true);
        const prefix = theme + '-pocket-' + scale + '-' + kind;
        const loaded = (state) => kind === 'video' ? state.videoSize?.[0] : state.iframeReady && state.iframe?.[2] > 0;
        const normal = await wait(loaded, 'Pocket ' + kind + ' did not load');
        assert.equal(normal.ui, scale);
        assert.equal(normal.theme, theme);
        await snap(prefix + '-portrait', normal);
        await tap(browser, 'Full');
        const full = await wait((state) => state.nativeFull, 'Pocket ' + kind + ' did not enter native Full');
        assert.deepEqual(full[kind === 'video' ? 'video' : 'iframe'], full.canvasRect);
        await snap(prefix + '-portrait-full', full);
        await browser.resize(height, width, dpr, true);
        const rotated = await wait((state) => state.canvas[1] === Math.round(width * dpr), 'Pocket did not rotate in Full');
        assert.equal(rotated.ui, scale);
        assert.deepEqual(rotated[kind === 'video' ? 'video' : 'iframe'], rotated.canvasRect);
        await snap(prefix + '-landscape-full', rotated);
        await browser.evaluate(() => document.exitFullscreen());
        const restored = await wait((state) => !state.nativeFull && state[kind === 'video' ? 'video' : 'iframe']?.[0] > 0,
          'Pocket ' + kind + ' did not restore tile geometry');
        await snap(prefix + '-landscape', restored);
      }
    }

    await scene(browser, appLink, theme, 393, 852, 3, true);
    const app = await wait((state) => state.iframeReady && state.iframe?.[2] > 0,
      'Pocket app did not load for theme and history checks');
    await browser.evaluate(() => {
      window.baselineFrame = document.querySelector('iframe');
      document.documentElement.requestFullscreen = async () => { throw new TypeError('Fullscreen denied'); };
    });
    await tap(browser, theme === 'default' ? 'Theme: Default' : 'Theme: Win-55');
    const rethemed = await wait((state) => state.theme !== theme, 'Pocket theme button did not switch themes');
    const sameFrame = () => browser.evaluate(() => window.baselineFrame === document.querySelector('iframe'));
    assert(await sameFrame(), 'theme switch keeps the same iframe');
    assert.equal(rethemed.iframeSource, app.iframeSource);
    await snap(theme + '-pocket-app-theme-switch', rethemed);
    await tap(browser, 'Full');
    const cssFull = await wait((state) => state.cssFull && state.pocketFullHistory, 'Pocket app did not enter CSS Full');
    assert(!cssFull.nativeFull);
    assert.deepEqual(cssFull.iframe, cssFull.canvasRect);
    await snap(theme + '-pocket-app-css-full', cssFull);
    await browser.evaluate(() => history.back());
    const back = await wait((state) => !state.cssFull && !state.pocketFullHistory && state.iframe?.[0] > 0,
      'Back did not exit CSS Full');
    assert(await sameFrame(), 'Back keeps the same iframe');
    assert.deepEqual(back.iframe, rethemed.iframe);
    await snap(theme + '-pocket-app-back', back);
    await browser.evaluate(() => history.forward());
    const forward = await wait((state) => !state.cssFull && state.pocketFullHistory && state.iframe?.[0] > 0,
      'Forward did not restore the history marker with normal tile geometry');
    assert(await sameFrame(), 'Forward keeps the same iframe');
    assert.deepEqual(forward.iframe, rethemed.iframe);
    await snap(theme + '-pocket-app-forward', forward);

    await scene(browser, videoLink, theme, 393, 852, 3, true);
    const video = await wait((state) => state.videoSize?.[0], 'Pocket video did not load for theme check');
    await browser.evaluate(() => {
      const video = window.baselineVideo = document.querySelector('video');
      video.pause();
      video.currentTime = 1;
    });
    await wait((state) => state.playback.time === 1 && state.playback.paused, 'Pocket video did not pause at 1 s');
    await tap(browser, theme === 'default' ? 'Theme: Default' : 'Theme: Win-55');
    const rethemedVideo = await wait((state) => state.theme !== theme, 'Pocket video theme did not switch');
    assert(await browser.evaluate(() => window.baselineVideo === document.querySelector('video')));
    assert.deepEqual(rethemedVideo.playback, { time: 1, paused: true, src: video.playback.src });
    assert.equal(rethemedVideo.url, video.url);
    await snap(theme + '-pocket-video-theme-switch', rethemedVideo);

    await scene(browser, '/?open=music/ambient/', theme, 393, 852, 3, true);
    await until(() => browser.evaluate(() => window.uiAudit.labels.some(({ label }) => label === '/music/ambient/')),
      'Pocket catalog did not open the nested folder');
    await tap(browser, 'Back');
    await until(() => browser.evaluate(() => window.uiAudit.labels.some(({ label }) => label === '/music/')),
      'Pocket catalog Back did not go up to the parent folder');
    await snap(theme + '-pocket-catalog-parent', await current());

    for (const [page, stages] of [
      ['design-system', ['[data-demo=environment] canvas', '[data-demo=footbars] canvas', '[data-demo=tiles] canvas', '[data-demo=maximized] canvas', '[data-demo=video-full] canvas']],
      ['pocket-design-system', ['#s-pmc .stage:nth-of-type(1) canvas', '#s-video .stage canvas', '#s-app .stage canvas']],
    ]) {
      for (const [index, selector] of stages.entries()) {
        const ui = page === 'design-system' ? 1.5 : 4;
        if (!index) await browser.open('/docs/' + page + '/?theme=' + theme + '&ui=1.5', 1121, 721, 2);
        const canvas = await until(() => browser.evaluate((selector) => {
          const target = document.querySelector(selector);
          if (!target) return null;
          return target.getContext('2d').getImageData(6, 6, 1, 1).data[3] && [target.width, target.height];
        }, selector), 'Design-system stage did not paint: ' + selector);
        await capture(browser, records, theme + '-' + page + '-' + (index + 1),
          { theme, mode: page, ui, dpr: 2, viewport: [1121, 721], canvas, selector }, selector);
      }
    }
  }
  const evidence = { browser: version, platform: process.platform, arch: process.arch, node: process.version, records };
  if (destination) await writeFile(join(destination, 'evidence.json'), JSON.stringify(evidence, null, 2) + '\n');
  t.diagnostic(`Recorded ${Object.keys(records).length} states on ${version}`);
  t.diagnostic(JSON.stringify(Object.fromEntries(Object.entries(records).filter(([, scene]) => scene.timing).map(([name, scene]) => [name, scene.timing]))));
});
