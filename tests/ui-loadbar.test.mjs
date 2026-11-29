import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { openBrowser } from './ui-baseline-browser.mjs';

const scales = [1, 1.5, 2];

// SHA-256 of each original Default frame's RGBA pixels, in scale order.
const defaultFrames = {
  load: [
    'c9cca0cd7ff3df1610a67fa65de74fb1bb6dc21aceb341415d083d008a1229a4',
    'b1685ed6e3c69a72d7024f31016a860e08b3bd4b9d8bd7cc149e27c8a37d3182',
    'e84740ece8b4ae22b353a10b6dc3f159ff4dc7de0c9b12ee583533f03141f3ff',
  ],
  done: [
    'd484c1b76d525e721398e1224292081907b48ea179de5333c6e01e7129d4355f',
    'a0cc139958daaf60c64399e1b72fb6ade773d148bf89b985c12439f7626dc6ac',
    'b3abdc23ca6dd0aa2e5c913897fa9dfcda11b97800dabbd3ff5729ec815f9421',
  ],
  errr: [
    'b9a955605cbdb1f8819832c17d13e21dd02871c12a4665cdb0390e8b7fdd7d95',
    '9e859d7204090dbff77d485b2cc9423645222dfdedd196fc1fa2e0dc2cd4baed',
    '98c03e70fe0a3f3edd84cd3a16b1c1d1710ec16fb389505054ba45c73d268d4a',
  ],
};

test('load bar pixels in Win-55 and Default', { timeout: 30000 }, async (t) => {
  const chromium = process.env.CHROMIUM || 'chromium';
  try {
    execFileSync(chromium, ['--version']);
  } catch (error) {
    if (process.env.CHROMIUM || error.code !== 'ENOENT') throw error;
    t.skip('Chromium is required to sample Canvas frames');
    return;
  }
  const browser = await openBrowser(t, chromium);
  await browser.open('/', 1121, 721, 1.25);
  const states = [
    { state: 'load', share: 0.5 },
    { state: 'done', share: 1 },
    { state: 'errr', share: 0 },
  ];
  const frames = await browser.evaluate(async (scales, states) => {
    const { Paint } = await import('/js/paint.js');
    const { loadBar, LOAD_W, LOAD_H } = await import('/js/widgets.js');
    const palette = await import('/js/theme.js');
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const x = 3, y = 3;

    function draw(theme, scale, load) {
      palette.setTheme(theme);
      canvas.width = Math.ceil((x * 2 + LOAD_W) * scale);
      canvas.height = Math.ceil((y * 2 + LOAD_H) * scale);
      ctx.fillStyle = palette.C.inset;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      loadBar(new Paint(ctx, scale), x, y, load);
    }

    function sample(scale) {
      const pixel = (length) => Math.round(length * scale);
      const left = pixel(x);
      const top = pixel(y);
      const right = pixel(x + LOAD_W);
      const bottom = pixel(y + LOAD_H);

      function colors(l, t, r, b) {
        const { data } = ctx.getImageData(l, t, r - l, b - t);
        const unique = new Set();
        for (let i = 0; i < data.length; i += 4) {
          unique.add('#' + Array.from(data.subarray(i, i + 3), (byte) => byte.toString(16).padStart(2, '0')).join(''));
        }
        return [...unique].sort();
      }

      const field = colors(left, bottom, right, bottom + 1)[0];
      const border = colors(left, bottom - 1, right, bottom);
      const innerLeft = pixel(x + 2);
      const innerTop = pixel(y + 2);
      const innerRight = pixel(x + LOAD_W - 2);
      const innerBottom = pixel(y + LOAD_H - 2);
      const middle = pixel(x + 1 + Math.floor((LOAD_W - 2) / 2));
      const fillTop = pixel(y + 1);
      return {
        leftFill: colors(pixel(x + 1), fillTop, middle, fillTop + 1),
        rightFill: colors(middle, fillTop, pixel(x + LOAD_W - 1), fillTop + 1),
        borderBlendsIntoField: border.includes(field),
        leftColors: colors(innerLeft, innerTop, middle, innerBottom),
        rightColors: colors(middle, innerTop, innerRight, innerBottom),
      };
    }

    return states.map((load) => scales.map((scale) => {
      draw('default', scale, load);
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const original = btoa(String.fromCharCode(...data));

      draw('win-55', scale, load);
      return { original, ...sample(scale) };
    }));
  }, scales, states);

  // Win-55 uses Navy by default and CGA green in its progress demo. Green
  // preserves the distinction between completion and a selected Pocket tab.
  const navy = '#000080', green = '#00aa00', white = '#ffffff', black = '#000000', red = '#aa0000';
  const completed = { fill: [green], colors: [black, green] };
  const error = { fill: [white], colors: [red, white] };
  const expectedColors = {
    load: [{ fill: [navy], colors: [navy, white] }, { fill: [white], colors: [black, white] }],
    done: [completed, completed],
    errr: [error, error],
  };

  for (const [index, { state }] of states.entries()) {
    await t.test(state, () => {
      const actual = frames[index];
      const defaultDigests = actual.map(({ original }) =>
        createHash('sha256').update(Buffer.from(original, 'base64')).digest('hex'));
      assert.deepEqual(defaultDigests, defaultFrames[state], 'Default matches its original pixels at each scale');
      const mismatches = actual.flatMap((frame, i) => {
        const notes = [];
        const scale = scales[i];
        if (frame.borderBlendsIntoField) notes.push(`${scale}x: bottom border blends into the field`);
        const [left, right] = expectedColors[state];
        const samples = [
          ['left fill', frame.leftFill, left.fill],
          ['right fill', frame.rightFill, right.fill],
          ['left interior', frame.leftColors, left.colors],
          ['right interior', frame.rightColors, right.colors],
        ];
        for (const [area, observed, expected] of samples) {
          if (observed.join() !== expected.join()) {
            notes.push(`${scale}x: ${area} has ${observed}, expected ${expected}`);
          }
        }
        return notes;
      });
      assert.deepEqual(mismatches, [], `Win-55 ${state} uses the theme palette and a continuous visible bottom border`);
    });
  }
});

test('tile footer fields share their outer top and bottom edges', { timeout: 30000 }, async (t) => {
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
  const themes = ['default', 'win-55'];
  const states = [
    { state: 'load', share: 0.5 },
    { state: 'done', share: 1 },
    { state: 'errr', share: 0 },
  ];
  const frames = [];
  for (const dpr of [1, 1.25]) {
    await browser.resize(1121, 721, dpr, false);
    const samples = await browser.evaluate(async (themes, states, scales) => {
      const { Paint } = await import('/js/paint.js');
      const { setTheme } = await import('/js/theme.js');
      const { view } = await import('/js/view.js');
      const { footBar } = await import('/js/widgets.js');
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const footer = { x: 3, y: 5, w: 300, h: 14 };
      view.dpr = window.devicePixelRatio;

      function fieldEdges() {
        const { width, height } = canvas;
        const { data } = ctx.getImageData(0, 0, width, height);
        const fields = [];
        let field;
        // Transparent gaps separate the sibling fields. Read the painted outer
        // edges in every physical column so narrow or stepped frames also fail.
        for (let x = 0; x < width; x++) {
          let top;
          let bottom;
          for (let y = 0; y < height; y++) {
            if (!data[(y * width + x) * 4 + 3]) continue;
            top ??= y;
            bottom = y;
          }
          if (top === undefined) {
            field = undefined;
            continue;
          }
          if (!field) fields.push(field = new Set());
          field.add(`${top}..${bottom}`);
        }
        return fields.map((edges) => [...edges].join(', '));
      }

      return themes.flatMap((theme) => {
        setTheme(theme);
        return states.flatMap((load) => scales.map((scale) => {
          view.ui = scale;
          canvas.width = Math.ceil((footer.x + footer.w + 3) * scale);
          canvas.height = Math.ceil((footer.y + footer.h + 3) * scale);
          footBar(new Paint(ctx, scale), footer, '/example/index.html', load, true);
          return { theme, state: load.state, scale, dpr: view.dpr, fields: fieldEdges() };
        }));
      });
    }, themes, states, scales);
    frames.push(...samples);
  }

  for (const theme of themes) {
    for (const { state } of states) {
      await t.test(`${theme} ${state}`, () => {
        const mismatches = frames.filter((frame) => frame.theme === theme && frame.state === state)
          .flatMap(({ dpr, scale, fields }) => {
            const [address, progress, keyboard] = fields;
            if (fields.length === 3 && !address.includes(',') && address === progress && address === keyboard) return [];
            return [`${scale}x, DPR ${dpr}: address ${address}, progress ${progress}, Keyboard ${keyboard}`];
          });
        assert.deepEqual(mismatches, [], 'address, progress and Keyboard have the same outer pixel edges');
      });
    }
  }
});
