import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { openBrowser, until } from './ui-baseline-browser.mjs';

const chromium = process.env.CHROMIUM || 'chromium';

async function openNoteBrowser(t) {
  try {
    execFileSync(chromium, ['--version']);
  } catch (error) {
    if (process.env.CHROMIUM || error.code !== 'ENOENT') throw error;
    t.skip('Chromium is required for the note command checks');
    return;
  }
  return openBrowser(t, chromium);
}

async function recordText(browser, modulePath) {
  await browser.evaluate(async (modulePath) => {
    const { Paint } = await import(modulePath);
    const text = Paint.prototype.text;
    const frames = window.canvasText = new WeakMap();
    const painters = new WeakMap();
    Paint.prototype.text = function (font, x, y, label, ...rest) {
      if (!painters.has(this)) {
        const frame = [];
        frames.set(this.ctx.canvas, frame);
        painters.set(this, frame);
      }
      painters.get(this).push({ x, y, label });
      return text.call(this, font, x, y, label, ...rest);
    };
  }, modulePath);
}

function frameWith(browser, selector, label) {
  return until(() => browser.evaluate((selector, label) => {
    const frame = window.canvasText.get(document.querySelector(selector));
    if (frame?.some((ink) => ink.label === label)) return frame;
  }, selector, label), 'Canvas did not paint ' + label);
}

function hintBeside(frame, label) {
  const command = frame.find((ink) => ink.label === label);
  return frame.filter((ink) => ink.y === command.y && ink.x < command.x)
    .sort((a, b) => b.x - a.x)[0]?.label;
}

async function arrow(browser, code) {
  for (const type of ['rawKeyDown', 'keyUp']) {
    await browser.send('Input.dispatchKeyEvent', { type, code, key: code });
  }
}

test('Desktop note shows ^ v beside Scroll and scrolls with both arrows', async (t) => {
  const browser = await openNoteBrowser(t);
  if (!browser) return;

  const markdown = Array.from({ length: 60 }, (_, i) => 'Paragraph' + i).join('\n\n');
  await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: '(' + ((body) => {
    const fetchFile = window.fetch;
    window.fetch = (input, init) => input === '/content/about.md'
      ? Promise.resolve(new Response(body))
      : fetchFile(input, init);
  }).toString() + ')(' + JSON.stringify(markdown) + ')' });
  await browser.open('/?open=about.md', 1121, 721, 2);
  await recordText(browser, '/js/paint.js');
  await browser.evaluate(() => {
    document.querySelector('#screen').focus();
    dispatchEvent(new Event('resize'));
  });

  const marker = 'Paragraph4';
  const initial = await frameWith(browser, '#screen', marker);
  const initialY = initial.find(({ label }) => label === marker).y;

  const moved = (direction) => until(() => browser.evaluate((marker, initialY, direction) => {
    const frame = window.canvasText.get(document.querySelector('#screen'));
    const y = frame?.find(({ label }) => label === marker)?.y;
    return y !== undefined && Math.sign(y - initialY) === direction;
  }, marker, initialY, direction), 'Arrow key did not move the note in the expected direction');

  await arrow(browser, 'ArrowDown');
  await moved(-1);
  await arrow(browser, 'ArrowUp');
  await moved(0);
  assert.equal(hintBeside(initial, 'Scroll'), '^ v', 'Desktop note shortcut beside Scroll');
});

test('Desktop stand shows ^ v beside Scroll, matching Volume', async (t) => {
  const browser = await openNoteBrowser(t);
  if (!browser) return;
  await browser.open('/docs/design-system/?net=fast&ui=1.5', 1121, 721, 2);
  await recordText(browser, '/site/js/paint.js');

  const keyBars = '[data-demo=keybars] canvas';
  const note = '[data-demo=note] canvas';
  await browser.evaluate((keyBars, note) => {
    for (const selector of [keyBars, note]) {
      document.querySelector(selector).dispatchEvent(new PointerEvent('pointerup'));
    }
  }, keyBars, note);

  const commands = await frameWith(browser, keyBars, 'Scroll');
  const tile = await frameWith(browser, note, 'Scroll');
  const volume = hintBeside(commands, 'Volume');
  assert.equal(volume, '^ v', 'Desktop stand shortcut beside Volume');
  assert.deepEqual([hintBeside(commands, 'Scroll'), hintBeside(tile, 'Scroll')], [volume, volume],
    'Desktop stand shortcuts beside Scroll in the key-bar specimen and note tile');
});
