import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { openBrowser, until } from './ui-baseline-browser.mjs';

const message = 'The last tile cannot be closed.';

async function openDesktop(t, path) {
  const chromium = process.env.CHROMIUM || 'chromium';
  try {
    execFileSync(chromium, ['--version']);
  } catch (error) {
    if (process.env.CHROMIUM || error.code !== 'ENOENT') throw error;
    t.skip('Chromium is required for the Desktop command bar checks');
    return;
  }

  const browser = await openBrowser(t, chromium);
  await browser.open('/?open=' + path, 1761, 901, 1.25);
  await browser.evaluate(async () => {
    const { Paint } = await import('/js/paint.js');
    const { textWidth } = await import('/js/font.js');
    const themes = await import('/js/theme.js');
    const frames = new WeakMap();
    const frameOf = (paint) => {
      if (paint.ctx.canvas.id !== 'screen') return;
      if (!frames.has(paint)) {
        const frame = { theme: themes.theme, scale: paint.dpr, boxes: [], labels: [] };
        frames.set(paint, frame);
        window.desktopFrame = frame;
      }
      return frames.get(paint);
    };
    const bevel = Paint.prototype.bevel;
    Paint.prototype.bevel = function (rect, ...args) {
      frameOf(this)?.boxes.push({ ...rect });
      return bevel.call(this, rect, ...args);
    };
    const text = Paint.prototype.text;
    Paint.prototype.text = function (font, x, y, label, ...args) {
      frameOf(this)?.labels.push({ label, x, y, w: textWidth(font, label), h: font.rows });
      return text.call(this, font, x, y, label, ...args);
    };
    const image = Paint.prototype.image;
    Paint.prototype.image = function (source, ...args) {
      const frame = frameOf(this);
      if (frame && source instanceof HTMLVideoElement) frame.video = source;
      return image.call(this, source, ...args);
    };
    document.querySelector('#screen').focus();
    dispatchEvent(new Event('resize'));
  });
  return browser;
}

async function keyPress(browser, code, key, modifiers = 8) {
  for (const type of ['rawKeyDown', 'keyUp']) {
    await browser.send('Input.dispatchKeyEvent', { type, code, key, modifiers });
  }
}

async function click(browser, { x, y, w, h }) {
  for (const type of ['mousePressed', 'mouseReleased']) {
    await browser.send('Input.dispatchMouseEvent', {
      type, button: 'left', clickCount: 1, x: x + w / 2, y: y + h / 2,
    });
  }
}

function commandBar(browser, theme, scale, hasMessage = false) {
  return until(() => browser.evaluate((theme, scale, message, hasMessage) => {
    const frame = window.desktopFrame;
    if (frame?.scale !== scale || frame.theme !== theme) return;
    const controls = [...document.querySelectorAll('#canvas-controls button[aria-label]')];
    const named = (pattern) => controls.find((node) => pattern.test(node.getAttribute('aria-label')));
    const themeButton = named(/^Theme: (?:Default|Win-55)\b/);
    const scaleButton = named(/^Scale$/);
    const ink = frame.labels.find((ink) => ink.label === message);
    if (!themeButton || !scaleButton || Boolean(ink) !== hasMessage) return;

    const rect = (node) => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return { x, y, w: width, h: height };
    };
    const paintedBox = (button) => {
      const css = rect(button);
      const raster = css.y * devicePixelRatio;
      const xpos = css.x * devicePixelRatio;
      return frame.boxes.find(({ x, y, w, h }) => Math.round(y * scale) === Math.round(raster)
        && Math.round(x * scale) === Math.round(xpos)
        && Math.round((x + w) * scale) === Math.round((css.x + css.w) * devicePixelRatio)
        && Math.round((y + h) * scale) === Math.round((css.y + css.h) * devicePixelRatio));
    };
    const themeBox = paintedBox(themeButton);
    const scaleBox = paintedBox(scaleButton);
    if (!themeBox || !scaleBox) return;
    const row = controls.filter((node) => rect(node).y === rect(scaleButton).y)
      .sort((a, b) => rect(a).x - rect(b).x);
    return {
      theme: themeBox, scale: scaleBox, themePoint: rect(themeButton), ink,
      previousIsTheme: row[row.indexOf(scaleButton) - 1] === themeButton,
      tile: frame.boxes[0],
    };
  }, theme, scale, message, hasMessage), 'Canvas did not paint the expected ' + theme + ' command bar at ' + scale + 'x');
}

const bottom = ({ y, h }) => y + h;
const right = ({ x, w }) => x + w;

test('Win-55 places Theme directly before Scale at fractional DPR and theme switches retain the Desktop session',
  { timeout: 30000 }, async (t) => {
    const path = 'video/teaser.webm';
    const browser = await openDesktop(t, path);
    if (!browser) return;

    const initial = await commandBar(browser, 'default', 2);
    assert.ok(bottom(initial.theme) < initial.scale.y, 'Default keeps Theme in the row above Scale');
    await until(() => browser.evaluate(async () => {
      const video = window.desktopFrame?.video;
      if (!video || !Number.isFinite(video.duration)) return;
      video.pause();
      video.currentTime = 1.25;
      window.sessionVideo = video;
      await new Promise((resolve) => video.addEventListener('seeked', resolve, { once: true }));
      return true;
    }), 'The video tile did not start and seek');

    await keyPress(browser, 'Enter', 'Enter');
    await until(() => browser.evaluate(() => document.title === 'pmc'), 'The catalog tile did not open');
    await keyPress(browser, 'ArrowLeft', 'ArrowLeft');
    await until(() => browser.evaluate((path) => new URLSearchParams(location.search).get('open') === path, path),
      'The selected video tile did not regain focus');

    const states = [];
    for (const scale of [2, 1, 1.5]) {
      await keyPress(browser, 'F2', 'F2');
      const win55 = await commandBar(browser, 'win-55', scale);
      states.push({ scale, themeY: win55.theme.y, scaleY: win55.scale.y, gap: win55.scale.x - right(win55.theme),
        previousIsTheme: win55.previousIsTheme });

      await click(browser, win55.themePoint);
      await commandBar(browser, 'default', scale);
      assert.deepEqual(await browser.evaluate(() => {
        const video = window.desktopFrame.video;
        return {
          sameVideo: video === window.sessionVideo,
          file: new URLSearchParams(location.search).get('open'),
          src: new URL(video.src).pathname,
          time: video.currentTime,
          paused: video.paused,
          tiles: [...document.querySelectorAll('#canvas-controls button[aria-label^="Close "]')]
            .map((button) => button.getAttribute('aria-label')).sort(),
        };
      }), { sameVideo: true, file: path, src: '/content/' + path, time: 1.25, paused: true, tiles: ['Close pmc', 'Close video'] });

      await keyPress(browser, 'F2', 'F2');
      await commandBar(browser, 'win-55', scale);
      await keyPress(browser, 'F2', 'F2');
      await commandBar(browser, 'default', scale);
      await keyPress(browser, 'KeyS', 'S');
    }
    assert.deepEqual(states.filter(({ themeY, scaleY, gap, previousIsTheme }) =>
      themeY !== scaleY || gap <= 0 || gap > 4 || !previousIsTheme), [],
    'Win-55 paints and hits Theme in the bottom command row immediately to the left of Scale');
  });

test('Win-55 reclaims an empty message row and opens it when a message is painted', { timeout: 30000 }, async (t) => {
  const browser = await openDesktop(t, 'about.md');
  if (!browser) return;

  const defaultEmpty = await commandBar(browser, 'default', 2);
  await keyPress(browser, 'KeyQ', 'Q');
  const defaultFilled = await commandBar(browser, 'default', 2, true);
  assert.deepEqual([defaultFilled.tile, defaultFilled.theme, defaultFilled.scale],
    [defaultEmpty.tile, defaultEmpty.theme, defaultEmpty.scale], 'Default keeps its message row reserved');
  await keyPress(browser, 'F2', 'F2');
  const empty = await commandBar(browser, 'win-55', 2);
  await keyPress(browser, 'KeyQ', 'Q');
  const filled = await commandBar(browser, 'win-55', 2, true);
  await keyPress(browser, 'Escape', 'Escape', 0);
  const cleared = await commandBar(browser, 'win-55', 2);

  assert.ok(filled.ink.y >= bottom(filled.tile) && bottom(filled.ink) <= filled.scale.y,
    'The complete message is above the lower commands and below the tile');
  assert.ok(filled.ink.x >= filled.tile.x && right(filled.ink) <= right(filled.tile),
    'The complete message is inside the horizontal tile rails');
  assert.deepEqual([filled.scale, cleared.scale], [empty.scale, empty.scale],
    'The command row stays in place as the message appears and clears');
  assert.deepEqual(cleared.tile, empty.tile, 'Clearing the message restores the original tile area');
  assert.ok(bottom(empty.tile) >= bottom(filled.tile) + filled.ink.h,
    'Win-55 gives the reserved message row back to the tile area while the message is empty');
  assert.equal(empty.scale.y - bottom(empty.tile), defaultEmpty.theme.y - bottom(defaultEmpty.tile),
    'Only the usual gap separates the tile from the commands when the message is empty');
});
