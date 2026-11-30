import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { openBrowser, until } from './ui-baseline-browser.mjs';

const chromium = process.env.CHROMIUM || 'chromium';
const output = process.env.SHARED_THEME_OUTPUT;
const viewport = [1760, 900, 1];
const videoPath = 'video/teaser.webm';
const appPath = '/content/games/plug-run.exe/index.html';

async function openDesktop(t, fixture, path = '/', size = viewport) {
  try {
    execFileSync(chromium, ['--version']);
  } catch (error) {
    if (output || process.env.CHROMIUM || error.code !== 'ENOENT') throw error;
    t.skip('Chromium is required for the shared theme checks');
    return;
  }
  const browser = await openBrowser(t, chromium);
  await browser.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(${fixture})()`,
  });
  await browser.open(path, ...size);
  await browser.evaluate(async () => {
    const { win55FontReady } = await import('/js/font.js');
    const { Paint } = await import('/js/paint.js');
    await win55FontReady;
    const screen = document.querySelector('#screen');
    const frames = new WeakMap();
    const { text, image } = Paint.prototype;
    Paint.prototype.text = function (font, x, y, label, ...args) {
      if (this.ctx.canvas === screen) {
        if (!frames.has(this)) {
          window.sharedThemeFrame = { scale: this.dpr, labels: [] };
          frames.set(this, window.sharedThemeFrame);
        }
        frames.get(this).labels.push({ label, x, y });
      }
      return text.call(this, font, x, y, label, ...args);
    };
    Paint.prototype.image = function (source, ...args) {
      if (this.ctx.canvas === screen && source instanceof HTMLVideoElement) window.paintedVideo = source;
      return image.call(this, source, ...args);
    };
    screen.focus();
    dispatchEvent(new Event('resize'));
  });
  return browser;
}

// Use the same activation exposed to keyboard and assistive technology.
async function activate(browser, label) {
  await until(() => browser.evaluate((label) => {
    const control = [...document.querySelectorAll('#canvas-controls [aria-label]')]
      .find((node) => node.getAttribute('aria-label') === label);
    if (!control) return;
    control.click();
    return true;
  }, label), 'Missing Desktop control ' + label);
}

async function key(browser, code, modifiers = 0) {
  for (const type of ['rawKeyDown', 'keyUp']) {
    await browser.send('Input.dispatchKeyEvent', { type, code, key: code, modifiers });
  }
}

function waitTheme(browser, caption) {
  return until(() => browser.evaluate((caption) =>
    window.sharedThemeFrame?.labels.some(({ label }) => label === caption), caption),
  'The Desktop did not paint the theme caption ' + caption);
}

function session(browser) {
  return browser.evaluate(() => {
    const iframe = document.querySelector('iframe');
    const video = window.paintedVideo;
    const { labels } = window.sharedThemeFrame;
    return {
      focus: new URLSearchParams(location.search).get('open'),
      sameFocus: document.activeElement === window.sessionFocus,
      tiles: [...document.querySelectorAll('#canvas-controls button[aria-label^="Close "]')]
        .map((button) => button.getAttribute('aria-label')).sort(),
      selection: [...document.querySelectorAll('button[aria-current=true]')]
        .map((button) => button.getAttribute('aria-label')),
      paragraphs: labels.filter(({ label }) => /^Paragraph\d+$/.test(label)),
      app: {
        sameFrame: iframe === window.sessionFrame,
        sameDocument: iframe?.contentDocument === window.sessionDocument,
        src: iframe?.contentWindow.location.pathname,
        visible: iframe?.getBoundingClientRect().width > 0,
        frames: Number(iframe?.contentWindow.n),
      },
      video: {
        same: video === window.sessionVideo,
        src: video && new URL(video.currentSrc).pathname,
        playing: video && !video.paused,
        time: video?.currentTime,
      },
    };
  });
}

test('Desktop theme switches retain a live four-tile session', { timeout: 30000 }, async (t) => {
  const browser = await openDesktop(t, () => {
    if (self !== top) return;
    const fetchFile = window.fetch;
    const note = Array.from({ length: 100 }, (_, i) => 'Paragraph' + i).join('\n\n');
    window.fetch = (url, ...args) => url === '/content/readme.md'
      ? Promise.resolve(new Response(note))
      : fetchFile(url, ...args);
  });
  if (!browser) return;

  await activate(browser, 'video/');
  await activate(browser, 'teaser.webm');
  await activate(browser, 'Parent folder');
  await activate(browser, 'games/');
  await activate(browser, 'plug-run.exe');
  await until(() => browser.evaluate((appPath) => {
    const frame = document.querySelector('iframe');
    const video = window.paintedVideo;
    if (frame?.contentWindow.location.pathname !== appPath || !frame.contentWindow.n
      || !frame.getBoundingClientRect().width || video?.readyState < 2 || !video?.paused) return;
    window.sessionFrame = frame;
    window.sessionDocument = frame.contentDocument;
    window.sessionVideo = video;
    return true;
  }, appPath), 'The app iframe and video did not become ready');

  const anchorY = ({ paragraphs }) => paragraphs.find(({ label }) => label === 'Paragraph20')?.y;
  const noteAtTop = new Map();
  for (const theme of ['vgui2', 'win-55']) {
    await waitTheme(browser, `Theme: ${theme}`);
    const top = await session(browser);
    assert.ok(top.paragraphs.some(({ label }) => label === 'Paragraph0'), theme + ' starts with the note at the top');
    noteAtTop.set(theme, anchorY(top));
    await key(browser, 'F2', 8);
  }
  await waitTheme(browser, 'Theme: vgui2');
  await browser.evaluate(async () => {
    const scroll = document.querySelector('#canvas-controls button[aria-label="Scroll"]');
    for (let i = 0; i < 15; i++) scroll.click();
    scroll.focus();
    window.sessionFocus = scroll;
    await new Promise((painted) => requestAnimationFrame(() => requestAnimationFrame(painted)));
  });
  await until(async () => {
    const { paragraphs } = await session(browser);
    return paragraphs.length && !paragraphs.some(({ label }) => label === 'Paragraph0');
  }, 'The note did not scroll past its first paragraph');

  // Slow the short example clip so it cannot finish while Chromium redraws both themes.
  await browser.evaluate(async () => {
    const video = window.sessionVideo;
    video.playbackRate = 0.25;
    await new Promise((resolve) => {
      video.addEventListener('seeked', resolve, { once: true });
      video.currentTime = 1;
    });
    await video.play();
  });

  const before = await session(browser);
  const scrolledBy = noteAtTop.get('vgui2') - anchorY(before);
  assert.ok(scrolledBy > 0, 'scrolling moves the painted note anchor up');
  assert.deepEqual(before.tiles, ['Close note', 'Close video', 'Close plug-run.exe', 'Close pmc'].sort());
  assert.equal(before.focus, 'readme.md');
  assert.equal(before.sameFocus, true);
  assert.ok(before.selection.includes('plug-run.exe'), 'the catalog cursor selects the launched app');
  assert.equal(before.video.src, '/content/' + videoPath);
  assert.equal(before.video.playing, true);

  for (const theme of ['win-55', 'vgui2']) {
    await key(browser, 'F2', 8);
    await waitTheme(browser, `Theme: ${theme}`);
    const after = await session(browser);
    assert.deepEqual(after.tiles, before.tiles, theme + ' keeps all four tiles open');
    assert.deepEqual(after.selection, before.selection, theme + ' keeps the catalog selection');
    assert.equal(after.focus, before.focus, theme + ' keeps the focused file');
    assert.equal(after.sameFocus, true, theme + ' keeps browser focus on Scroll');
    assert.equal(noteAtTop.get(theme) - anchorY(after), scrolledBy,
      theme + ' keeps the note scroll offset');
    assert.equal(after.app.sameFrame, true, theme + ' keeps the same iframe');
    assert.equal(after.app.sameDocument, true, theme + ' keeps the iframe document');
    assert.equal(after.app.src, appPath, theme + ' keeps the launched app');
    assert.equal(after.app.visible, true, theme + ' keeps the app visible');
    assert.ok(after.app.frames >= before.app.frames, theme + ' keeps the app counter');
    assert.equal(after.video.same, true, theme + ' keeps the playing video element');
    assert.equal(after.video.src, before.video.src, theme + ' keeps the selected video file');
    assert.equal(after.video.playing, true, theme + ' keeps playback active');
    assert.ok(after.video.time >= before.video.time && after.video.time < before.video.time + 0.75,
      theme + ' continues playback from the original position');
    await until(() => browser.evaluate((frames, time) =>
      window.sessionFrame.contentWindow.n > frames && window.sessionVideo.currentTime > time,
    after.app.frames, after.video.time), 'The app and video stopped advancing after switching to ' + theme);
    if (theme === 'vgui2') assert.deepEqual(after.paragraphs, before.paragraphs, 'the same note lines return at the same offsets');
  }
});

async function capture(browser, name, clip) {
  if (!output) return;
  await mkdir(output, { recursive: true });
  const { data } = await browser.send('Page.captureScreenshot', {
    format: 'png', clip: { ...clip, scale: 1 },
  });
  await writeFile(join(output, name + '.png'), Buffer.from(data, 'base64'));
}

function commandRow(browser) {
  return browser.evaluate(() => {
    const scale = document.querySelector('#canvas-controls [aria-label="Scale"]').getBoundingClientRect();
    return { x: 0, y: Math.floor(scale.top) - 4, width: innerWidth, height: Math.ceil(innerHeight - scale.top + 4) };
  });
}

function catalogRow(browser, state) {
  return until(() => browser.evaluate((state) => {
    const frame = window.sharedThemeFrame;
    if (!frame) return;
    const status = frame.labels.find(({ label }) =>
      state === 'done' ? label.startsWith('example.txt | ') : label.startsWith('.. | up one level | '));
    if (!status) return;
    const fields = frame.labels.filter(({ x, y }) => x > status.x && Math.abs(y - status.y) <= 3);
    const progress = fields.find(({ label }) => label === state);
    if (!progress) return;
    if (state === 'done' && !fields.some(({ label, x }) => label === '2026-11-30' && x > progress.x)) return;
    // The crop includes the complete footer in both panels and the controls below it.
    const y = Math.floor(status.y * frame.scale / devicePixelRatio) - 12;
    return { x: 0, y, width: innerWidth, height: innerHeight - y };
  }, state), 'The Desktop did not paint the catalog status ' + state);
}

test('Desktop paints the normal command bar and all catalog states in both themes', { timeout: 30000 }, async (t) => {
  const browser = await openDesktop(t, () => {
    if (self !== top) return;
    const fetchFile = window.fetch;
    window.fetch = (url, ...args) => {
      if (url === '/content/') return Promise.resolve(Response.json([
        { name: 'audit-catalog', type: 'directory', mtime: '2026-11-30' },
      ]));
      if (url === '/content/audit-catalog/') return Promise.resolve(Response.json([
        { name: 'restricted', type: 'directory', mtime: '2026-11-30' },
        { name: 'example.txt', type: 'file', size: 42, mtime: '2026-11-30T00:00:00Z' },
      ]));
      if (url === '/content/audit-catalog/restricted/') {
        return new Promise((resolve) => {
          window.failListing = () => resolve(new Response(null, { status: 403 }));
        });
      }
      return fetchFile(url, ...args);
    };
  }, '/?open=audit-catalog/', [1120, 700, 2]);
  if (!browser) return;

  // Pointer selection leaves the file in the catalog. Activating a row would open the file.
  const file = await until(() => browser.evaluate(() => {
    const control = document.querySelector('#canvas-controls [aria-label="example.txt"]');
    if (!control) return;
    const { x, y, width, height } = control.getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  }), 'The sample file did not appear in the catalog');
  for (const type of ['mousePressed', 'mouseReleased']) {
    await browser.send('Input.dispatchMouseEvent', { ...file, type, button: 'left', clickCount: 1 });
  }

  for (const [theme, caption] of [['default', 'Theme: vgui2'], ['win-55', 'Theme: win-55']]) {
    await waitTheme(browser, caption);
    await capture(browser, theme + '-desktop-command-bar', await commandRow(browser));
    await capture(browser, theme + '-catalog-done', await catalogRow(browser, 'done'));
    await key(browser, 'F2', 8);
  }

  await activate(browser, 'restricted/');
  await until(() => browser.evaluate(() => typeof window.failListing === 'function'), 'The restricted folder did not request its listing');
  for (const state of ['load', 'errr']) {
    for (const [theme, caption] of [['default', 'Theme: vgui2'], ['win-55', 'Theme: win-55']]) {
      await waitTheme(browser, caption);
      await capture(browser, theme + '-catalog-' + state, await catalogRow(browser, state));
      await key(browser, 'F2', 8);
    }
    if (state === 'load') await browser.evaluate(() => { window.failListing(); });
  }
});
