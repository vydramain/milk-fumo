import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { openBrowser } from './ui-baseline-browser.mjs';

const codes = {
  '..': 'Up', folder: 'Fd', 'demo.exe': 'Ap', 'audio.mp3': 'Sn', 'image.png': 'Im',
  'video.webm': 'Vi', 'note.md': 'Tx', 'file.bin': 'Fi',
};

const linear = (value) => {
  const srgb = value / 255;
  return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
};

function oklab(rgb) {
  const [r, g, b] = rgb.map(linear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  ];
}

function contrast(a, b) {
  const luminance = (rgb) => {
    const [r, g, b] = rgb.map(linear);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05;
  };
  const la = luminance(a), lb = luminance(b);
  return Math.max(la, lb) / Math.min(la, lb);
}

function colorFailures(markers, label) {
  assert.deepEqual(Object.fromEntries(markers.map(({ name, code }) => [name, code])), codes,
    label + ' displays the original marker code for every entry');
  const failures = [];
  const colors = markers.map(({ ink }) => oklab(ink));
  // Use a perceptual distance so two nearly identical RGB values cannot satisfy the color check.
  let closest = { distance: Infinity };
  for (const [i, a] of markers.entries()) {
    for (const [j, b] of markers.entries()) {
      if (j <= i) continue;
      const distance = Math.hypot(...colors[i].map((value, channel) => value - colors[j][channel]));
      if (distance < closest.distance) closest = { distance, a, b };
    }
    const ratio = contrast(a.ink, a.background);
    if (ratio < 4.5) failures.push(label + ' ' + a.code + ' has only ' + ratio.toFixed(2) + ':1 text contrast');
  }
  const { distance, a, b } = closest;
  if (distance < 0.06) failures.push(label + ' ' + a.code + '/' + b.code + ' have OKLab distance ' + distance.toFixed(3));
  return failures;
}

test('Win-55 catalog marker colors', { timeout: 30000 }, async (t) => {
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
  await browser.evaluate(async (names) => {
    const { Paint } = await import('/js/paint.js');
    const { setTheme } = await import('/js/theme.js');
    const { win55FontReady } = await import('/js/font.js');
    const { PmcPane } = await import('/js/pmc.js');
    const { Pocket } = await import('/js/pocket.js');
    const { Hits } = await import('/js/widgets.js');
    const { list } = await import('/js/catalog.js');
    await win55FontReady;
    setTheme('win-55');

    const swatch = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const rgbAt = (ctx, x, y) => Array.from(ctx.getImageData(x, y, 1, 1).data.slice(0, 3));

    class Frame extends Paint {
      labels = [];

      constructor(w, h, scale) {
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(w * scale);
        canvas.height = Math.ceil(h * scale);
        super(canvas.getContext('2d', { willReadFrequently: true }), scale);
      }

      text(font, x, y, code, color, ...args) {
        const background = rgbAt(this.ctx, Math.round(x * this.dpr), Math.round((y + font.rows / 2) * this.dpr));
        swatch.fillStyle = 'rgb(' + background.join(',') + ')';
        swatch.fillRect(0, 0, 1, 1);
        swatch.fillStyle = color;
        swatch.fillRect(0, 0, 1, 1);
        this.labels.push({ x, y, code, ink: rgbAt(swatch, 0, 0), background });
        return super.text(font, x, y, code, color, ...args);
      }

      markers(hits, prefix) {
        return hits.list.filter(({ on }) => on.accessible?.id.startsWith(prefix)).map(({ r, on }) => {
          const name = on.accessible.id.slice(prefix.length);
          const text = this.labels.find(({ x, y }) =>
            x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h);
          return { ...text, name, current: on.accessible.current };
        });
      }
    }

    const dir = 'marker-fixture';
    const listing = names.filter((name) => name !== '..').map((name) => ({
      name, type: ['folder', 'demo.exe'].includes(name) ? 'directory' : 'file',
      size: 42, mtime: '2020-01-01',
    }));
    const fetch = globalThis.fetch;
    let desktop, pocket;
    try {
      globalThis.fetch = (url, ...args) => {
        if (url === '/content/' + dir + '/') return Promise.resolve(Response.json(listing));
        if (url === '/content/' + dir + '/folder/') return Promise.resolve(Response.json([]));
        return fetch(url, ...args);
      };
      desktop = new PmcPane({ drawHeld: new Set(), requestDraw() {} }, dir);
      await Promise.all(desktop.panels.map((_, i) => desktop.reload(i, dir)));
      pocket = new Pocket(() => {}, { stub: {} });
      pocket.stub = null;
      await pocket.changeDir(dir);
      pocket.open('pmc');
      await list(dir + '/folder');
    } finally {
      globalThis.fetch = fetch;
    }

    window.catalogMarkers = (mode, w, h, scale) => {
      const draw = (focused) => {
        const frame = new Frame(w, h, scale);
        if (mode === 'Desktop') {
          const hits = new Hits();
          desktop.draw(frame, { x: 0, y: 0, w, h }, hits, focused);
          return frame.markers(hits, 'row:0:' + dir + '/');
        }
        pocket.render(frame, w, h);
        return frame.markers(pocket.hits, 'row:' + dir + '/');
      };

      if (mode !== 'Desktop') pocket.moveCursor(-names.length);
      const regular = new Map(), selected = [], idle = [];
      for (let i = 0; i < names.length; i++) {
        if (mode === 'Desktop') desktop.selectRow(0, i);
        else if (i > 0) pocket.moveCursor(1);
        for (const marker of draw(true)) {
          if (marker.current) selected.push(marker);
          else regular.set(marker.name, marker);
        }
        if (mode === 'Desktop') idle.push(...draw(false).filter(({ current }) => current));
      }
      return { regular: [...regular.values()], selected, idle };
    };
  }, Object.keys(codes));

  for (const [mode, w, h, scales] of [
    ['Desktop', 960, 480, [1, 1.5, 2]],
    ['Pocket portrait', 320, 400, [1]],
    ['Pocket landscape', 400, 320, [1]],
  ]) {
    await t.test(mode + ' retains readable, distinct marker colors', async () => {
      const failures = [];
      for (const scale of scales) {
        const { regular, selected, idle } = await browser.evaluate(
          (mode, w, h, scale) => window.catalogMarkers(mode, w, h, scale), mode, w, h, scale);
        const label = mode + ' ' + scale + 'x';
        failures.push(...colorFailures(regular, label + ' regular'));
        failures.push(...colorFailures(selected, label + ' selected'));
        if (mode === 'Desktop') failures.push(...colorFailures(idle, label + ' unfocused cursor'));
      }
      assert.equal(failures.length, 0, failures.join('\n'));
    });
  }
});
