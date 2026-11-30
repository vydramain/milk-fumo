import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { openBrowser, until } from './ui-baseline-browser.mjs';

const chromium = process.env.CHROMIUM || 'chromium';
const portrait = [393, 852, 3];
const landscape = [852, 393, 3];
const longName = 'Wide report '.repeat(18).trimEnd() + '.md';
const longPath = 'title-fixture/' + longName;
const files = [
  ['note', 'music/ambient/liner_notes.md'],
  ['image', 'images/sketch_01.png'],
  ['player', 'music/ambient/track_01.mp3'],
  ['video', 'video/teaser.webm'],
  ['app', 'games/plug-run.exe'],
];

async function openFile(browser, path, viewport, theme = 'default') {
  const query = new URLSearchParams({ open: path, 'test-theme': theme });
  await browser.open('/?' + query, ...viewport, true);
  await browser.evaluate(async () => {
    const { Paint } = await import('/js/paint.js');
    const { textWidth, win55FontReady } = await import('/js/font.js');
    await win55FontReady;
    const drawText = Paint.prototype.text;
    let lastFrame;
    // Observe the text sent to the real Canvas, including its measured layout bounds.
    Paint.prototype.text = function (font, x, y, label, color, scale = 1, ...rest) {
      if (this.ctx.canvas.id === 'screen' && label) {
        if (lastFrame !== this) {
          lastFrame = this;
          // The address can change before Canvas paints the newly selected file.
          window.fileTitleFrame = { search: location.search, labels: [] };
        }
        const canvas = this.ctx.canvas.getBoundingClientRect();
        const unit = this.dpr / devicePixelRatio;
        window.fileTitleFrame.labels.push({
          label, left: canvas.left + x * unit, top: canvas.top + y * unit,
          right: canvas.left + (x + textWidth(font, label, scale)) * unit,
          bottom: canvas.top + (y + font.rows * scale) * unit,
        });
      }
      return drawText.call(this, font, x, y, label, color, scale, ...rest);
    };
    dispatchEvent(new Event('resize'));
  });
}

function scene(browser, path) {
  return until(() => browser.evaluate((path) => {
    const frame = window.fileTitleFrame;
    if (!frame || frame.search !== location.search || new URLSearchParams(frame.search).get('open') !== path) return;
    const controls = document.querySelector('#canvas-controls');
    const theme = [...controls.querySelectorAll('button')].find((button) =>
      /^Theme: (vgui2|win-55)$/.test(button.getAttribute('aria-label')));
    const tabs = [...controls.querySelectorAll('[role="tab"]')];
    const selected = tabs.find((tab) => tab.getAttribute('aria-selected') === 'true');
    if (!theme || !selected) return;
    const themeRect = theme.getBoundingClientRect();
    const tabRect = selected.getBoundingClientRect();
    const tab = selected.getAttribute('aria-label');
    const inRow = (label, row) => label.top >= row.top && label.bottom <= row.bottom;
    return {
      title: frame.labels.filter((label) => inRow(label, themeRect) && label.left < themeRect.left),
      tab, paintedTab: frame.labels.some((label) =>
        label.label === tab && inRow(label, tabRect) && label.left >= tabRect.left && label.right <= tabRect.right),
      tabCount: tabs.length,
      canvasLeft: document.querySelector('#screen').getBoundingClientRect().left,
      theme: theme.getAttribute('aria-label'),
      themeLeft: themeRect.left,
    };
  }, path), 'The Pocket file tile did not open for ' + path);
}

test('Pocket file titles and type tabs in Chromium', { timeout: 60000 }, async (t) => {
  try {
    execFileSync(chromium, ['--version']);
  } catch (error) {
    if (process.env.CHROMIUM || error.code !== 'ENOENT') throw error;
    t.skip('Chromium is required for Pocket file title checks');
    return;
  }
  const browser = await openBrowser(t, chromium);
  await browser.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(${(name) => {
      if (self !== top || location.pathname !== '/') return;
      const theme = new URLSearchParams(location.search).get('test-theme');
      localStorage.setItem('milk-fumo-theme', theme);
      const fetchContent = window.fetch;
      window.fetch = (url, ...args) => {
        if (url === '/content/title-fixture/') {
          return Promise.resolve(Response.json([{ name, type: 'file', size: 16, mtime: '2026-01-01' }]));
        }
        if (url === '/content/title-fixture/' + encodeURIComponent(name)) {
          return Promise.resolve(new Response('# Example note'));
        }
        return fetchContent(url, ...args);
      };
    }})(${JSON.stringify(longName)})`,
  });

  for (const [type, path] of files) {
    await t.test(type + ' shows the filename in the title and the type on the tab', async () => {
      await openFile(browser, path, portrait);
      const { title, tab, paintedTab } = await scene(browser, path);
      assert.equal(tab, type);
      assert.equal(paintedTab, true, 'the lower tab paints its type');
      assert.deepEqual([...new Set(title.map(({ label }) => label))], [path.split('/').at(-1)],
        'the title contains only the filename');
    });
  }

  await t.test('Next changes the title in the same audio tile', async () => {
    const first = 'music/ambient/track_01.mp3';
    const second = 'music/ambient/track_02.mp3';
    await openFile(browser, first, portrait);
    const before = await scene(browser, first);
    const next = await browser.evaluate(() => {
      const button = document.querySelector('#canvas-controls button[aria-label="Next"]');
      const { x, y, width, height } = button.getBoundingClientRect();
      return { x: x + width / 2, y: y + height / 2 };
    });
    await browser.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [next] });
    await browser.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const after = await scene(browser, second);
    assert.deepEqual([before.tab, after.tab, before.tabCount, after.tabCount], ['player', 'player', 1, 1]);
    assert.deepEqual([before.title.at(-1)?.label, after.title.at(-1)?.label], ['track_01.mp3', 'track_02.mp3'],
      'the title follows the selected track');
  });

  for (const theme of ['default', 'win-55']) {
    await t.test(theme + ' keeps a long filename in the title area', async () => {
      const captions = {};
      for (const [orientation, viewport] of [['portrait', portrait], ['landscape', landscape]]) {
        await openFile(browser, longPath, viewport, theme);
        const { title, canvasLeft, theme: themeLabel, themeLeft } = await scene(browser, longPath);
        assert.equal(themeLabel, theme === 'default' ? 'Theme: vgui2' : 'Theme: win-55');
        assert.ok(title.length, orientation + ' paints a visible title');
        for (const { left, right } of title) {
          assert.ok(left >= canvasLeft && right <= themeLeft, orientation + ' keeps the title before the theme button');
        }
        captions[orientation] = title.at(-1).label;
      }
      for (const [orientation, caption] of Object.entries(captions)) {
        const prefix = caption.replace(/(?:…|\.\.\.)$/, '');
        assert.ok(prefix && longName.startsWith(prefix) && prefix.length < longName.length,
          orientation + ' shows a clipped filename prefix, got ' + JSON.stringify(caption));
      }
      assert.ok(captions.landscape.length > captions.portrait.length, 'the wider title area fits more of the filename');
    });
  }
});
