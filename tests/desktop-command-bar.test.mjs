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
    Paint.prototype.bevel = function (rect, width, raised) {
      frameOf(this)?.boxes.push({ ...rect, raised });
      return bevel.call(this, rect, width, raised);
    };
    const text = Paint.prototype.text;
    Paint.prototype.text = function (font, x, y, label, color, ...args) {
      frameOf(this)?.labels.push({ label, x, y, w: textWidth(font, label), h: font.rows, color });
      return text.call(this, font, x, y, label, color, ...args);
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

async function click(browser, { x, y, w = 0, h = 0 }) {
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
    const themeButton = named(/^(?:vgui2|win-55|Theme: (?:vgui2|win-55|Default|Win-55))$/);
    const scaleButton = named(/^Scale$/);
    const ink = frame.labels.find((ink) => ink.label === message);
    if (!themeButton || !scaleButton || Boolean(ink) !== hasMessage) return;

    const rect = (node) => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return { x, y, w: width, h: height };
    };
    const canvas = document.querySelector('#screen').getBoundingClientRect();
    const paintedBox = (button) => {
      const css = rect(button);
      const pixelX = (x) => Math.round((x - canvas.left) * devicePixelRatio);
      const pixelY = (y) => Math.round((y - canvas.top) * devicePixelRatio);
      return frame.boxes.findLast(({ x, y, w, h }) => Math.round(x * scale) === pixelX(css.x)
        && Math.round(y * scale) === pixelY(css.y)
        && Math.round((x + w) * scale) === pixelX(css.x + css.w)
        && Math.round((y + h) * scale) === pixelY(css.y + css.h));
    };
    const themeBox = paintedBox(themeButton);
    const scaleBox = paintedBox(scaleButton);
    if (!themeBox || !scaleBox) return;
    const labelsIn = (box) => frame.labels.filter(({ x, y }) =>
      x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h)
      .sort((a, b) => a.x - b.x).map(({ label, color }) => ({ label, color }));
    const row = controls.filter((node) => rect(node).y === rect(scaleButton).y)
      .sort((a, b) => rect(a).x - rect(b).x);
    const position = frame.labels.find(({ label }) => label === 'Position');
    return {
      theme: themeBox, scale: scaleBox, themePoint: rect(themeButton), ink, dpr: devicePixelRatio,
      order: row.map((button) => button.getAttribute('aria-label')),
      origin: { x: canvas.left, y: canvas.top },
      tile: frame.boxes[0], themeLabels: labelsIn(themeBox), scaleLabels: labelsIn(scaleBox),
      playerTimes: position && frame.labels
        .filter(({ y, label }) => y === position.y && /^\d{2}:\d{2}$/.test(label))
        .sort((a, b) => a.x - b.x).map(({ label }) => label),
      clockLabels: frame.labels.filter(({ label }) => /^\d{2}:\d{2}$/.test(label)),
    };
  }, theme, scale, message, hasMessage), 'Canvas did not paint the expected ' + theme + ' command bar at ' + scale + 'x');
}

const bottom = ({ y, h }) => y + h;
const right = ({ x, w }) => x + w;

test('Both themes place Theme before Scale at fractional DPR and theme switches retain the Desktop session',
  { timeout: 30000 }, async (t) => {
    const path = 'video/teaser.webm';
    const browser = await openDesktop(t, path);
    if (!browser) return;

    await commandBar(browser, 'default', 2);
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
      await click(browser, win55.themePoint);
      const defaultBar = await commandBar(browser, 'default', scale);
      for (const [theme, bar] of [['default', defaultBar], ['win-55', win55]]) {
        assert.equal(bar.playerTimes?.length, 2, theme + ' paints the position and duration');
        assert.equal(bar.playerTimes[0], '00:01', theme + ' paints the paused position');
        states.push({ theme, scale, sameRow: bar.theme.y === bar.scale.y,
          gap: bar.scale.x - right(bar.theme), order: bar.order });
      }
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

      await click(browser, defaultBar.themePoint);
      await commandBar(browser, 'win-55', scale);
      await keyPress(browser, 'F2', 'F2');
      await commandBar(browser, 'default', scale);
      await keyPress(browser, 'KeyS', 'S');
    }
    for (const { theme, scale, sameRow, gap, order } of states) {
      assert.ok(sameRow && gap > 0, theme + ' places Theme to the left of Scale at ' + scale + 'x');
      assert.deepEqual(order, ['Focus', 'Open', 'Move', 'Resize', 'Close', theme === 'default' ? 'Theme: vgui2' : 'Theme: win-55', 'Scale']);
    }
  });

test('Desktop shows compact theme captions and no wall clock', { timeout: 30000 }, async (t) => {
  const browser = await openDesktop(t, 'about.md');
  if (!browser) return;

  for (const [theme, caption] of [['default', 'Theme: vgui2'], ['win-55', 'Theme: win-55']]) {
    const bar = await commandBar(browser, theme, 2);
    assert.deepEqual(bar.clockLabels, [], theme + ' does not paint a clock in the note workspace');
    const [shortcut, label] = bar.scaleLabels;
    assert.deepEqual(bar.themeLabels, [
      { label: 'Shift+F2', color: shortcut.color },
      { label: caption, color: label.color },
    ], theme + ' paints the shortcut as separate key ink before the theme caption');
    await keyPress(browser, 'F2', 'F2');
  }
});

test('Desktop Theme stays visibly pressed after changing theme until mouse release', { timeout: 30000 }, async (t) => {
  const browser = await openDesktop(t, 'about.md');
  if (!browser) return;

  await keyPress(browser, 'F2', 'F2');
  const win55 = await commandBar(browser, 'win-55', 2);
  const { x, y, w, h } = win55.themePoint;
  const mouse = { button: 'left', clickCount: 1, x: x + w / 2, y: y + h / 2 };
  await browser.send('Input.dispatchMouseEvent', { ...mouse, type: 'mousePressed' });
  const held = await commandBar(browser, 'default', 2);

  await browser.send('Input.dispatchMouseEvent', { ...mouse, type: 'mouseReleased' });
  await browser.evaluate(() => new Promise((ready) => requestAnimationFrame(() => requestAnimationFrame(ready))));
  const released = await commandBar(browser, 'default', 2);
  assert.deepEqual([held.theme.raised, released.theme.raised], [false, true],
    'The new Default button is sunken during the hold and raised after release');
});

test('Desktop Theme pointer hit matches its painted edges in both themes', { timeout: 30000 }, async (t) => {
  const browser = await openDesktop(t, 'about.md');
  if (!browser) return;
  const mismatches = [];

  for (const scale of [2, 1, 1.5]) {
    for (const theme of ['win-55', 'default']) {
      await keyPress(browser, 'F2', 'F2');
      const bar = await commandBar(browser, theme, scale);
      const left = Math.round(bar.theme.x * scale);
      const rightEdge = Math.round(right(bar.theme) * scale);
      const top = Math.round(bar.theme.y * scale);
      const bottomEdge = Math.round(bottom(bar.theme) * scale);
      const midX = (left + rightEdge) / 2;
      const midY = (top + bottomEdge) / 2;
      const edges = [
        ['left', left, midY, 1, 0], ['right', rightEdge, midY, -1, 0],
        ['top', midX, top, 0, 1], ['bottom', midX, bottomEdge, 0, -1],
      ];
      const other = theme === 'default' ? 'win-55' : 'default';
      for (const [edge, x, y, dx, dy] of edges) {
        for (const offset of [-0.25, 0.25]) {
          await click(browser, {
            x: bar.origin.x + (x + offset * dx) / bar.dpr,
            y: bar.origin.y + (y + offset * dy) / bar.dpr,
          });
          const actual = await browser.evaluate(() => localStorage.getItem('milk-fumo-theme'));
          const expected = offset > 0 ? other : theme;
          if (actual !== expected) mismatches.push({ theme, scale, edge, offset, expected, actual });
          if (actual !== theme) await keyPress(browser, 'F2', 'F2');
          await commandBar(browser, theme, scale);
        }
      }
    }
    await keyPress(browser, 'KeyS', 'S');
  }
  assert.deepEqual(mismatches, [], 'Theme responds just inside each painted edge and remains unchanged just outside');
});

test('Both themes reclaim an empty message row and open it when a message is painted', { timeout: 30000 }, async (t) => {
  const browser = await openDesktop(t, 'about.md');
  if (!browser) return;

  for (const theme of ['win-55', 'default']) {
    await keyPress(browser, 'F2', 'F2');
    const empty = await commandBar(browser, theme, 2);
    await keyPress(browser, 'KeyQ', 'Q');
    const filled = await commandBar(browser, theme, 2, true);
    await keyPress(browser, 'Escape', 'Escape', 0);
    const cleared = await commandBar(browser, theme, 2);

    assert.ok(filled.ink.y >= bottom(filled.tile) && bottom(filled.ink) <= filled.scale.y,
      theme + ' shows the complete message between the tile and the command row');
    assert.ok(filled.ink.x >= filled.tile.x && right(filled.ink) <= right(filled.tile),
      theme + ' contains the complete message inside the horizontal tile rails');
    assert.deepEqual([filled.scale, cleared.scale, filled.theme, cleared.theme],
      [empty.scale, empty.scale, empty.theme, empty.theme], theme + ' keeps both commands in place as the message appears and clears');
    assert.deepEqual(cleared.tile, empty.tile, theme + ' restores the original tile area when the message clears');
    assert.ok(bottom(empty.tile) >= bottom(filled.tile) + filled.ink.h,
      theme + ' gives the reserved message row back to the tile area while the message is empty');
  }
});
