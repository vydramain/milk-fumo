import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { openBrowser } from './ui-baseline-browser.mjs';

const chromium = process.env.CHROMIUM || 'chromium';

async function browserEnv(t) {
  if (process.platform !== 'linux') return process.env;
  const profile = await mkdtemp(fileURLToPath(new URL('../.fontconfig-', import.meta.url)));
  t.after(() => rm(profile, { recursive: true, force: true }));
  const config = join(profile, 'fonts.conf');
  // Exercise the browser with antialiasing enabled even on hosts using monochrome system text.
  await writeFile(config, `<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">
<fontconfig>
  <include>/etc/fonts/fonts.conf</include>
  <match target="font">
    <edit name="antialias" mode="assign"><bool>true</bool></edit>
  </match>
</fontconfig>
`);
  return { ...process.env, FONTCONFIG_FILE: config };
}

async function openTextBrowser(t) {
  try {
    execFileSync(chromium, ['--version']);
  } catch (error) {
    if (process.env.CHROMIUM || error.code !== 'ENOENT') throw error;
    t.skip('Chromium is required for the Canvas pixel readback');
    return;
  }

  const browser = await openBrowser(t, chromium, await browserEnv(t));
  await browser.open('/', 1121, 721, 1.25);
  return browser;
}

test('Desktop 1.5× glyphs use only the text and background colors in both themes', async (t) => {
  const browser = await openTextBrowser(t);
  if (!browser) return;
  const { fontLoaded, samples } = await browser.evaluate(async () => {
    const { uiFont, win55FontReady } = await import('/js/font.js');
    const { Paint } = await import('/js/paint.js');
    const palette = await import('/js/theme.js');
    const fontLoaded = await win55FontReady;
    const canvas = document.createElement('canvas');
    canvas.width = 240;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    // Paint uses device pixels per UI pixel, so Desktop 1.5× is independent of browser DPR.
    const paint = new Paint(ctx, 1.5);
    const readColor = (x) => Array.from(ctx.getImageData(x, 0, 1, 1).data).join(',');
    const samples = [];
    for (const theme of ['default', 'win-55']) {
      palette.setTheme(theme);
      const { win, text } = palette.C;
      const font = uiFont();
      for (const [style, scale, bold, italic] of [
        ['regular', 1, false, false],
        ['bold', 1, true, false],
        ['italic', 1, false, true],
        ['italic heading', 2, false, true],
      ]) {
        ctx.fillStyle = text;
        ctx.fillRect(0, 0, 1, 1);
        const ink = readColor(0);
        ctx.fillStyle = win;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        const background = readColor(0);
        paint.text(font, 3, 3, 'Quick 12', text, scale, bold, italic);
        const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const intermediate = new Set();
        let inkPixels = 0;
        let backgroundPixels = 0;
        for (let i = 0; i < data.length; i += 4) {
          const color = data.subarray(i, i + 4).join(',');
          if (color === ink) inkPixels++;
          else if (color === background) backgroundPixels++;
          else intermediate.add(color);
        }
        samples.push({ theme, style, inkPixels, backgroundPixels, intermediate: [...intermediate] });
      }
    }
    return { fontLoaded, samples };
  });

  assert.equal(fontLoaded, true, 'the actual Win-55 font loaded');
  for (const { theme, style, inkPixels, backgroundPixels } of samples) {
    assert.ok(inkPixels > 0 && backgroundPixels > 0, `${theme} ${style} has visible ink and background`);
  }
  const shades = samples.flatMap(({ theme, style, intermediate }) =>
    intermediate.length ? [`${theme} ${style}: ${intermediate.length} extra RGBA colors (e.g. ${intermediate[0]})`] : []);
  assert.deepEqual(shades, [], 'glyph edges have no intermediate shades');
});

test('Desktop 1.5× repeats Win-55 text across frames without rerasterizing', async (t) => {
  const browser = await openTextBrowser(t);
  if (!browser) return;
  const { fontLoaded, operations, first, second } = await browser.evaluate(async () => {
    const { uiFont, win55FontReady } = await import('/js/font.js');
    const { Paint } = await import('/js/paint.js');
    const { setTheme } = await import('/js/theme.js');
    const fontLoaded = await win55FontReady;
    setTheme('win-55');
    const font = uiFont();
    const canvas = document.createElement('canvas');
    canvas.width = 180;
    canvas.height = 48;
    const ctx = canvas.getContext('2d');
    const getImageData = ctx.getImageData;
    const samples = [
      [3, 3, 'Wave 12', 1, false, false],
      [13, 11, 'Wave 12', 1, false, false],
      [3, 3, '12 Wave', 1, false, false],
      [3, 3, 'Wave 12', 2, false, false],
      [3, 3, 'Wave 12', 1, true, false],
      [3, 3, 'Wave 12', 1, false, true],
    ];

    function render() {
      const paint = new Paint(ctx, 1.5);
      return samples.map(([x, y, label, scale, bold, italic]) => {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        paint.text(font, x, y, label, '#000', scale, bold, italic);
        const { data } = getImageData.call(ctx, 0, 0, canvas.width, canvas.height);
        const ink = [];
        for (let pixel = 0; pixel < canvas.width * canvas.height; pixel++) {
          if (data[pixel * 4 + 3]) ink.push([pixel % canvas.width, Math.floor(pixel / canvas.width)]);
        }
        const left = Math.min(...ink.map(([x]) => x));
        const top = ink[0]?.[1];
        return { left, top, shape: ink.map(([x, y]) => [x - left, y - top]) };
      });
    }

    const operations = { getImageData: 0, fillText: 0 };
    const contexts = [CanvasRenderingContext2D.prototype, OffscreenCanvasRenderingContext2D.prototype];
    const restore = [];
    for (const context of contexts) {
      for (const method of Object.keys(operations)) {
        const original = context[method];
        context[method] = function (...args) {
          operations[method]++;
          return original.apply(this, args);
        };
        restore.push(() => { context[method] = original; });
      }
    }
    try {
      const first = render();
      operations.getImageData = 0;
      operations.fillText = 0;
      return { fontLoaded, operations, first, second: render() };
    } finally {
      restore.forEach((reset) => reset());
    }
  });

  assert.equal(fontLoaded, true, 'the actual Win-55 font loaded');
  assert.ok(first.every(({ shape }) => shape.length > 0), 'all text samples paint visible ink');
  assert.deepEqual(second, first, 'the next frame paints the same pixels');
  const [regular, moved, text, scale, bold, italic] = first;
  assert.deepEqual([moved.left - regular.left, moved.top - regular.top], [15, 12], 'moving text shifts the ink');
  assert.deepEqual(moved.shape, regular.shape, 'moving text preserves its shape');
  for (const [name, sample] of Object.entries({ text, scale, bold, italic })) {
    assert.notDeepEqual(sample.shape, regular.shape, 'changing ' + name + ' changes the raster');
  }
  assert.deepEqual(operations, { getImageData: 0, fillText: 0 }, 'the next frame reuses already rasterized text');
});

test('Desktop 1.5× preserves the left edge of compressed Win-55 fallback glyphs', async (t) => {
  const browser = await openTextBrowser(t);
  if (!browser) return;
  const result = await browser.evaluate(async () => {
    const { textWidth, uiFont, win55FontReady } = await import('/js/font.js');
    const { Paint } = await import('/js/paint.js');
    const { setTheme } = await import('/js/theme.js');
    const fontLoaded = await win55FontReady;
    setTheme('win-55');
    const font = uiFont();
    const label = ' '.repeat(25) + '😀'.repeat(20);
    const width = textWidth(font, label);
    const x = 6.49, y = 13.28, scale = 1.5;
    const canvas = document.createElement('canvas');
    canvas.width = 560;
    canvas.height = 52;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const pixels = () => ctx.getImageData(0, 0, canvas.width, canvas.height).data;

    new Paint(ctx, scale).text(font, x, y, label, '#000');
    const actual = pixels();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.font = `${font.rows}px ${font.family}`;
    ctx.fontKerning = 'none';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    const naturalWidth = ctx.measureText(label).width;
    ctx.translate(Math.round(x * scale), Math.round(y * scale));
    ctx.scale(scale, scale);
    ctx.fillText(label, 0, font.ascent, width);
    const expected = pixels();

    let referenceInk = 0, missing = 0, extra = 0;
    for (let alpha = 3; alpha < expected.length; alpha += 4) {
      const ink = expected[alpha] >= 128;
      if (ink) referenceInk++;
      if (ink && !actual[alpha]) missing++;
      if (!ink && actual[alpha]) extra++;
    }
    return { fontLoaded, naturalWidth, width, referenceInk, missing, extra };
  });

  assert.equal(result.fontLoaded, true, 'the actual Win-55 font loaded');
  assert.ok(result.naturalWidth > result.width && result.referenceInk > 0,
    'the native reference squeezes visible fallback glyphs into the reserved width');
  const { missing, extra } = result;
  assert.deepEqual({ missing, extra }, { missing: 0, extra: 0 },
    'the solid raster preserves every thresholded native ink pixel within the canvas');
});
