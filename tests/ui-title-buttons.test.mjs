import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { openBrowser, until } from './ui-baseline-browser.mjs';

const scales = [1, 1.5, 2];

async function inspectTitles(browser, theme, dpr) {
  await browser.resize(1121, 721, dpr, false);
  return browser.evaluate(async (theme, scales) => {
    const { Paint } = await import('/js/paint.js');
    const { leaf, newLayout, split, titleRect } = await import('/js/layout.js');
    const palette = await import('/js/theme.js');
    const { view } = await import('/js/view.js');
    const { Workspace } = await import('/js/workspace.js');
    palette.setTheme(theme);
    view.dpr = window.devicePixelRatio;

    const frame = document.createElement('canvas');
    const ctx = frame.getContext('2d');
    const title = document.createElement('canvas');
    const titleCtx = title.getContext('2d', { willReadFrequently: true });
    const W = 963, H = 540;
    const leftId = 'note', rightId = 'files';

    function desktop(scale) {
      const workspace = new Workspace(() => {}, { stub: {} });
      workspace.stub = null;
      workspace.L = newLayout(split('h', leaf([leftId]), leaf([rightId])));
      workspace.panes.set(leftId, { label: 'Note', body: { draw() {} } });
      workspace.panes.set(rightId, { label: 'Files', body: { draw() {} } });
      workspace.render(new Paint(ctx, scale), W, H);
      return workspace;
    }

    function buttons(workspace, bar, scale) {
      title.width = Math.ceil((bar.x + bar.w + 1) * scale);
      title.height = Math.ceil((bar.y + bar.h + 1) * scale);
      // The title controls and label on a transparent canvas let us distinguish
      // their painted pixels from the checkerboard or gradient underneath.
      workspace.titleBar(new Paint(titleCtx, scale), leftId, bar);
      const { width, height } = title;
      const { data } = titleCtx.getImageData(0, 0, width, height);
      const alpha = (x, y) => data[4 * (y * width + x) + 3];
      const color = (x, y) => {
        const i = 4 * (y * width + x);
        return (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
      };
      const columns = [];
      let column;
      for (let x = 0; x < width; x++) {
        const rows = [];
        for (let y = 0; y < height; y++) {
          if (alpha(x, y)) rows.push(y);
        }
        if (!rows.length) {
          column = undefined;
          continue;
        }
        if (!column) columns.push(column = { left: x, rows: [] });
        column.rows.push(rows);
      }
      const ink = parseInt(palette.C.bright.slice(1), 16);
      return [columns[0], columns.at(-1)].map(({ left, rows }) => {
        const right = left + rows.length;
        const top = Math.min(...rows.map((ys) => ys[0]));
        const bottom = Math.max(...rows.map((ys) => ys.at(-1))) + 1;
        const rectangle = columns.length >= 3 && rows.every((ys) => ys[0] === top && ys.length === bottom - top);
        const glyph = [];
        for (let x = left + 1; x < right - 1; x++) {
          for (let y = top + 1; y < bottom - 1; y++) {
            if (color(x, y) === ink) glyph.push({ x, y });
          }
        }
        const corner = Math.ceil(2 * scale);
        const side = (start, end, pixel) => Array.from(
          { length: end - start - 2 * corner }, (_, i) => pixel(start + corner + i),
        );
        const edges = [
          side(left, right, (x) => color(x, top)),
          side(left, right, (x) => color(x, bottom - 1)),
          side(top, bottom, (y) => color(left, y)),
          side(top, bottom, (y) => color(right - 1, y)),
        ];
        const fill = parseInt(palette.C.win.slice(1), 16);
        return {
          left, right, top, bottom, rectangle,
          outlined: edges.every((edge) => edge.length > 0 && edge.every((pixel) => pixel === edge[0] && pixel !== fill)),
          glyph: glyph.length ? {
            x: (Math.min(...glyph.map(({ x }) => x)) + Math.max(...glyph.map(({ x }) => x)) + 1) / 2,
            y: (Math.min(...glyph.map(({ y }) => y)) + Math.max(...glyph.map(({ y }) => y)) + 1) / 2,
          } : null,
        };
      });
    }

    function misses(scale, box, label) {
      const { left, right, top, bottom } = box;
      const x = (left + right) / 2, y = (top + bottom) / 2;
      const points = [
        ['left outside', left - 0.25, y, false], ['left on edge', left, y, true], ['left inside', left + 0.25, y, true],
        ['right inside', right - 0.25, y, true], ['right on edge', right, y, false], ['right outside', right + 0.25, y, false],
        ['top outside', x, top - 0.25, false], ['top on edge', x, top, true], ['top inside', x, top + 0.25, true],
        ['bottom inside', x, bottom - 0.25, true], ['bottom on edge', x, bottom, false], ['bottom outside', x, bottom + 0.25, false],
      ];
      return points.flatMap(([edge, deviceX, deviceY, want]) => {
        const workspace = desktop(scale);
        // Convert physical sample to CSS pixels, then use the Desktop input transform.
        const toUi = (pixel) => pixel / view.dpr * (view.dpr / view.ui);
        workspace.pointerDown(toUi(deviceX), toUi(deviceY));
        workspace.pointerUp(toUi(deviceX), toUi(deviceY));
        const close = !workspace.panes.has(leftId);
        const maximize = workspace.L.max === leftId;
        return close === (label === 'X' && want) && maximize === (label === 'M' && want) ? []
          : [label + ' ' + edge + ' produced close=' + close + ', maximize=' + maximize];
      });
    }

    return scales.map((scale) => {
      view.ui = scale;
      frame.width = Math.ceil(W * scale);
      frame.height = Math.ceil(H * scale);
      const workspace = desktop(scale);
      const bar = titleRect(workspace.tiles[0].r);
      const [close, maximize] = buttons(workspace, bar, scale);
      const [barLeft, barTop, barRight, barBottom] =
        [bar.x, bar.y, bar.x + bar.w, bar.y + bar.h].map((edge) => Math.round(edge * scale));
      const horizontal = [close.left - barLeft, barRight - maximize.right];
      const vertical = [close.top - barTop, barBottom - close.bottom];
      const errors = [];
      // Independent rounding of the opposite edges can differ by one device pixel.
      const rounding = Number.isInteger(scale) ? 0 : 1;
      if (Math.min(...horizontal) < 1 || Math.abs(horizontal[0] - horizontal[1]) > rounding) {
        errors.push('title side insets are ' + horizontal.join(' and ') + ' px');
      }
      if (close.top !== maximize.top || close.bottom !== maximize.bottom || Math.abs(vertical[0] - vertical[1]) > rounding) {
        errors.push('button frames do not share the vertical center of the title');
      }
      for (const [label, box] of [['X', close], ['M', maximize]]) {
        if (!box.rectangle || !box.outlined) errors.push(label + ' lacks four straight contrasting borders');
        const { left, right, top, bottom, glyph } = box;
        if (!glyph || Math.abs(glyph.x - (left + right) / 2) > 1 || Math.abs(glyph.y - (top + bottom) / 2) > 1) {
          errors.push(label + ' ink is not centered (ink ' + JSON.stringify(glyph) +
            ', frame center ' + [(left + right) / 2, (top + bottom) / 2].join(', ') + ')');
        }
        errors.push(...misses(scale, box, label));
      }
      return { scale, dpr: view.dpr, errors };
    });
  }, theme, scales);
}

for (const theme of ['default', 'win-55']) {
  test('Desktop ' + theme + ' title buttons center straight frames and hit only within their painted edges', { timeout: 30000 }, async (t) => {
    const chromium = process.env.CHROMIUM || 'chromium';
    try {
      execFileSync(chromium, ['--version']);
    } catch (error) {
      if (process.env.CHROMIUM || error.code !== 'ENOENT') throw error;
      t.skip('Chromium is required to sample Canvas frames');
      return;
    }
    const browser = await openBrowser(t, chromium);
    await browser.open('/', 1121, 721, 1);
    const results = [];
    for (const dpr of [1, 1.25]) results.push(...await inspectTitles(browser, theme, dpr));
    const errors = results.flatMap(({ scale, dpr, errors }) =>
      errors.map((error) => scale + 'x, DPR ' + dpr + ': ' + error));
    assert.deepEqual(errors, [], 'X and M use centered, inset painted rectangles for their commands');
  });
}

test('Desktop title commands respect physical edges after Chromium delivers fractional pointer coordinates',
  { timeout: 30000 }, async (t) => {
    const chromium = process.env.CHROMIUM || 'chromium';
    try {
      execFileSync(chromium, ['--version']);
    } catch (error) {
      if (process.env.CHROMIUM || error.code !== 'ENOENT') throw error;
      t.skip('Chromium is required to dispatch real mouse events');
      return;
    }

    const browser = await openBrowser(t, chromium);
    await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${() => {
      if (self !== top) return;
      document.addEventListener('DOMContentLoaded', async () => {
        const { Paint } = await import('/js/paint.js');
        const { T } = await import('/js/texts.js');
        const text = Paint.prototype.text;
        window.lastTileMessage = false;
        Paint.prototype.text = function (font, x, y, label, ...args) {
          if (this.ctx.canvas.id === 'screen' && label === T.onlyOneTile) window.lastTileMessage = true;
          return text.call(this, font, x, y, label, ...args);
        };
      });
    }})()` });

    async function click(x, y) {
      await browser.evaluate(() => { window.lastTileMessage = false; });
      for (const type of ['mousePressed', 'mouseReleased']) {
        await browser.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
      }
      return browser.evaluate(async () => {
        await new Promise((ready) => requestAnimationFrame(() => requestAnimationFrame(ready)));
        const maximize = document.querySelector('#canvas-controls [aria-label="Maximize note"]');
        return { close: window.lastTileMessage, maximize: maximize?.getAttribute('aria-pressed') === 'true' };
      });
    }

    const openNote = () => browser.open('/?open=readme.md', 1320, 900, 1.25);
    await openNote();
    const failures = [];
    for (const theme of ['default', 'win-55']) {
      await browser.evaluate((theme) => localStorage.setItem('milk-fumo-theme', theme), theme);
      await openNote();
      const controls = await until(() => browser.evaluate(() => {
        if (window.lastTileMessage === undefined) return;
        const canvas = document.querySelector('#screen').getBoundingClientRect();
        return ['Close note', 'Maximize note'].map((label) => {
          const button = document.querySelector('#canvas-controls [aria-label="' + label + '"]');
          if (!button) return;
          // The inline overlay coordinates preserve the physical Canvas edges.
          // DOMRect would expose browser layout rounding to 1/64 CSS px.
          const { left, top, width, height } = button.style;
          const pixel = (css) => Math.round(parseFloat(css) * devicePixelRatio);
          return {
            label, x: pixel(left), y: pixel(top), w: pixel(width), h: pixel(height),
            canvasX: canvas.left, canvasY: canvas.top, dpr: devicePixelRatio,
          };
        }).filter(Boolean);
      }).then((rects) => rects?.length === 2 && rects), 'The note title controls did not render');

      for (const { label, x, y, w, h, canvasX, canvasY, dpr } of controls) {
        const midX = x + w / 2, midY = y + h / 2;
        const points = [
          ['left', x, midY, 1, 0, true], ['right', x + w, midY, 1, 0, false],
          ['top', midX, y, 0, 1, true], ['bottom', midX, y + h, 0, 1, false],
        ];
        const toX = (pixel) => canvasX + pixel / dpr;
        const toY = (pixel) => canvasY + pixel / dpr;
        for (const [edge, edgeX, edgeY, dx, dy, inclusive] of points) {
          for (const [offset, activates] of [[-0.25, !inclusive], [0, inclusive], [0.25, inclusive]]) {
            const cssX = toX(edgeX + offset * dx), cssY = toY(edgeY + offset * dy);
            const actual = await click(cssX, cssY);
            const expected = { close: activates && label === 'Close note', maximize: activates && label === 'Maximize note' };
            if (actual.close !== expected.close || actual.maximize !== expected.maximize) {
              failures.push(`${theme}: ${label}, ${edge} ${offset} px at (${cssX}, ${cssY}) produced ${JSON.stringify(actual)}`);
            }
            if (actual.maximize) await click(toX(midX), toY(midY));
          }
        }
      }
    }
    assert.deepEqual(failures, [], 'Chromium mouse events activate left/top edges and exclude right/bottom edges');
  });
