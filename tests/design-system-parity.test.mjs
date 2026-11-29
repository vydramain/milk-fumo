import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { openBrowser, until } from './ui-baseline-browser.mjs';

const chromium = process.env.CHROMIUM || 'chromium';
const themes = ['default', 'win-55'];

async function openStand(t, name, theme) {
  try {
    execFileSync(chromium, ['--version']);
  } catch (error) {
    if (process.env.CHROMIUM || error.code !== 'ENOENT') throw error;
    t.skip('Chromium is required for the design-system parity checks');
    return;
  }

  const browser = await openBrowser(t, chromium);
  if (name === 'design-system') {
    await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${() => {
      if (self !== top) return;
      // The selected fixture is unavailable and is no longer the first folder in the root listing.
      let fetch = window.fetch.bind(window);
      Object.defineProperty(window, 'fetch', {
        configurable: true,
        get: () => fetch,
        set: (next) => {
          fetch = async (input, ...args) => {
            const path = new URL(input, location.href).pathname;
            if (path === '/docs/design-system/content/apps/') return new Response(null, { status: 403 });
            const response = await next(input, ...args);
            if (path !== '/docs/design-system/content/' || !response.ok) return response;
            const entries = await response.json();
            return Response.json([{ name: 'about', type: 'directory', mtime: '2026-11-04' }, ...entries]);
          };
        },
      });
    }})()` });
  }
  await browser.open('/docs/' + name + '/?theme=' + theme + '&net=fast&ui=1.5', 1121, 721, 2);
  await browser.evaluate(async () => {
    const { Paint } = await import('/site/js/paint.js');
    const text = Paint.prototype.text;
    const stages = window.stageLabels = new WeakMap();
    const labels = new WeakMap();
    Paint.prototype.text = function (font, x, y, label, ...args) {
      if (!labels.has(this)) {
        const drawn = [];
        labels.set(this, drawn);
        stages.set(this.ctx.canvas, drawn);
      }
      labels.get(this).push(label);
      return text.call(this, font, x, y, label, ...args);
    };
    for (const canvas of document.querySelectorAll('.stage canvas')) {
      canvas.dispatchEvent(new PointerEvent('pointerup'));
    }
  });
  return browser;
}

for (const theme of themes) {
  test(`Desktop stand shows the selected folder's failed listing in ${theme}`, async (t) => {
    const browser = await openStand(t, 'design-system', theme);
    if (!browser) return;
    const canvas = '[data-demo=pmc-folder] canvas';
    const labels = await until(() => browser.evaluate((selector) => {
      const labels = window.stageLabels.get(document.querySelector(selector)) || [];
      if (labels.includes('done') && labels.includes('View: apps')) return labels;
    }, canvas), 'Desktop folder stage did not load its root listing');
    const status = labels.find((label) => label.startsWith('apps/ '));
    assert.match(status, /^apps\/ \| - \| total /, 'the selected folder status reflects the failed listing');
  });

  test(`Pocket stand shows its advertised catalog Back and Full scenes in ${theme}`, async (t) => {
    const browser = await openStand(t, 'pocket-design-system', theme);
    if (!browser) return;
    const overlays = await until(() => browser.evaluate(() => {
      const video = document.querySelector('#s-video > div:last-child video');
      const app = document.querySelector('#s-app > div:nth-child(2) iframe');
      if (!video?.videoWidth || !app?.getAttribute('src') || app.contentDocument?.readyState !== 'complete') return;
      return [video, app].map((element) => {
        const rect = (node) => {
          const { left, top, right, bottom } = node.getBoundingClientRect();
          return [left, top, right, bottom];
        };
        return [rect(element), rect(element.closest('.stage').querySelector('canvas'))];
      });
    }), 'Pocket Full fixture media did not load');
    for (const [overlay, canvas] of overlays) {
      assert.deepEqual(overlay, canvas, 'the Full media overlay fills its stage Canvas');
    }

    const back = await until(() => browser.evaluate(() => {
      const stage = document.querySelector('#s-pmc > div:nth-child(4)');
      const labels = window.stageLabels.get(stage.querySelector('canvas')) || [];
      const path = labels.find((label) => label.startsWith('/'));
      const row = labels.find((label) => label.startsWith('music '));
      if (path && labels.includes('done') && row) {
        return { path, row, caption: stage.querySelector('.cap').textContent };
      }
    }), 'Pocket Back stage did not paint the folder path and the row for the folder it left');
    assert.equal(back.path, back.caption.match(/^Back in (\/[^\s:]*):/)?.[1], 'the painted Back destination matches the caption');
    assert.match(back.row, /^music \| /, 'the selected folder status uses the ASCII field separator');
  });
}
