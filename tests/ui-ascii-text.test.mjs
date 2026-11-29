import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import { openBrowser, until } from './ui-baseline-browser.mjs';

const root = new URL('../', import.meta.url);
const typographic = /[\u00ab\u00b7\u00bb\u00d7\u2010-\u201f\u2022\u2026\u2039\u203a\u2190-\u21ff\u2264\u2500-\u257f\u2713]/u;
const chromium = process.env.CHROMIUM || 'chromium';

async function textBrowser(t) {
  try {
    execFileSync(chromium, ['--version']);
  } catch (error) {
    if (process.env.CHROMIUM || error.code !== 'ENOENT') throw error;
    t.skip('Chromium is required to check displayed interface labels');
    return;
  }
  return openBrowser(t, chromium);
}

test('application and design stand source uses ASCII punctuation for authored text', async () => {
  const findings = [];
  for (const directory of ['site/', 'docs/design-system/', 'docs/pocket-design-system/']) {
    const files = await readdir(new URL(directory, root), { recursive: true });
    for (const name of files.sort()) {
      if (!/\.(?:html|css|js|mjs|md|txt|json)$/.test(name)) continue;
      const file = directory + name;
      // These modules define glyph shapes and fallback data.
      if (file === 'site/js/font.js' || file === 'site/js/font_data.js') continue;
      const source = await readFile(new URL(file, root), 'utf8');
      source.split('\n').forEach((line, i) => {
        if (typographic.test(line)) findings.push(file + ':' + (i + 1) + ': ' + line.trim());
      });
    }
  }
  assert.equal(findings.length, 0, 'typographic punctuation in application or stand source:\n' + findings.join('\n'));
});

for (const theme of ['default', 'win-55']) {
  test('Desktop note uses ASCII field labels and preserves its Unicode filename and Markdown in ' + theme, async (t) => {
    const browser = await textBrowser(t);
    if (!browser) return;

    const name = '“notes”—→×….md';
    const sample = '“heading”—→×…';
    const path = '/content/' + encodeURIComponent(name);
    const mockNote = (path, name, sample) => {
      const fetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = new URL(input, location.href).pathname;
        if (url === path) return Promise.resolve(new Response('# ' + sample));
        if (url === '/content/') {
          return Promise.resolve(Response.json([{ name, type: 'file', mtime: '2026-11-30', size: 32 }]));
        }
        return fetch(input, init);
      };
    };
    await browser.send('Page.addScriptToEvaluateOnNewDocument', {
      source: '(' + mockNote + ')(...' + JSON.stringify([path, name, sample]) + ')',
    });
    await browser.open('/?open=' + encodeURIComponent(name), 1121, 721, 2);
    await browser.evaluate(async (theme) => {
      const { setTheme } = await import('/js/theme.js');
      const { Paint } = await import('/js/paint.js');
      setTheme(theme);
      const text = Paint.prototype.text;
      const frames = new WeakMap();
      Paint.prototype.text = function (font, x, y, label, ...args) {
        if (this.ctx.canvas.id === 'screen') {
          if (!frames.has(this)) frames.set(this, []);
          window.noteLabels = frames.get(this);
          window.noteLabels.push(label);
        }
        return text.call(this, font, x, y, label, ...args);
      };
      dispatchEvent(new Event('resize'));
    }, theme);

    if (theme === 'default') {
      const glyphs = await browser.evaluate(async () => {
        const { RV, glyphOf } = await import('/js/font.js');
        return ['×', 'x', '—', '-'].map((character) => glyphOf(RV, character));
      });
      assert.deepEqual(glyphs[0], glyphs[1], 'the Default bitmap renderer still draws the multiplication glyph as x');
      assert.notDeepEqual(glyphs[2], glyphs[3], 'the Default bitmap renderer still has a distinct em dash');
      assert.ok(glyphs[2].some((row) => row !== 0), 'the em dash emits visible bitmap ink');
    }

    const labels = await until(() => browser.evaluate((sample) => {
      if (window.noteLabels?.includes(sample)) return window.noteLabels;
    }, sample), 'Markdown heading did not reach the Canvas with its original glyphs');
    const footer = labels.find((label) => label.startsWith(name) && label.includes('MD'));
    assert.ok(footer, 'the note footer displays the filename with its original glyphs');
    const type = footer.slice(name.length, footer.indexOf('MD') + 2);
    const keyboard = labels.find((label) => label.startsWith('Keyboard:'));
    assert.deepEqual([type, keyboard],
      [' | MD', 'Keyboard: -'], 'the note footer uses ASCII separators and a hyphen for inactive Keyboard');
  });
}

test('both design stands display scale and dimension labels with ASCII x', async (t) => {
  const browser = await textBrowser(t);
  if (!browser) return;

  await browser.open('/docs/design-system/?net=fast&ui=1.5', 1121, 721, 2);
  const scale = await browser.evaluate(() => document.body.innerText.match(/At (1\.5.)/u)?.[1]);
  await browser.open('/docs/pocket-design-system/?net=fast', 1121, 721, 2);
  const sizes = await until(() => browser.evaluate(() => {
    const cells = document.querySelectorAll('#devices-table tr')[1]?.cells;
    if (cells) return [cells[1].textContent, cells[2].textContent];
  }), 'Pocket stand did not render the phone sizes');

  assert.deepEqual([scale, ...sizes], ['1.5x', '375x667 @2', '750x1334'],
    'Desktop scale and Pocket CSS and device dimensions use ASCII x');
});

test('Desktop font stand displays the rule glyphs and describes single-cell fallbacks', async (t) => {
  const browser = await textBrowser(t);
  if (!browser) return;

  const selector = '[data-demo=type-rv] canvas';
  await browser.open('/docs/design-system/?net=fast&ui=1.5', 1121, 721, 2);
  await browser.evaluate(async (selector) => {
    const { Paint } = await import('/site/js/paint.js');
    const canvas = document.querySelector(selector);
    const text = Paint.prototype.text;
    window.fontSpecimenLabels = [];
    Paint.prototype.text = function (font, x, y, label, ...args) {
      if (this.ctx.canvas === canvas) window.fontSpecimenLabels.push(label);
      return text.call(this, font, x, y, label, ...args);
    };
    canvas.dispatchEvent(new PointerEvent('pointerup'));
  }, selector);
  const labels = await until(() => browser.evaluate(() => {
    if (window.fontSpecimenLabels.length) return window.fontSpecimenLabels;
  }), 'Desktop bitmap font specimen did not draw');

  const rules = ['·', '│', '─', '—'];
  assert.deepEqual({
    ruleGlyphs: rules.filter((glyph) => labels.includes(glyph)),
    fallbackCaption: labels.find((label) => label.startsWith('ASCII fallbacks:')),
  }, {
    ruleGlyphs: rules,
    fallbackCaption: 'ASCII fallbacks: "quotes", >, x, .',
  }, 'the specimen displays its rule glyphs and accurately lists the fallback forms');
});
