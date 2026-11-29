import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { openBrowser, until } from './ui-baseline-browser.mjs';

const chromium = process.env.CHROMIUM || 'chromium';

async function openAppBrowser(t) {
  try {
    execFileSync(chromium, ['--version']);
  } catch (error) {
    if (process.env.CHROMIUM || error.code !== 'ENOENT') throw error;
    t.skip('Chromium is required for the accessibility checks');
    return;
  }

  const browser = await openBrowser(t, chromium);
  await browser.send('Accessibility.enable');
  await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${() => {
    if (self !== top) return;
    const labels = window.canvasLabels = new Map();
    const requestFrame = window.requestAnimationFrame;
    window.requestAnimationFrame = (callback) => requestFrame((time) => {
      labels.clear();
      callback(time);
    });
    document.addEventListener('DOMContentLoaded', async () => {
      const { Paint } = await import('/js/paint.js');
      const drawText = Paint.prototype.text;
      Paint.prototype.text = function (font, x, y, label, ...rest) {
        const canvas = this.ctx.canvas;
        if (canvas.id === 'screen') {
          const { left, top } = canvas.getBoundingClientRect();
          const scale = this.dpr / devicePixelRatio;
          const point = { x: left + (x + 1) * scale, y: top + (y + 2) * scale };
          const previous = labels.get(label);
          if (!previous || previous.y < point.y || (previous.y === point.y && previous.x < point.x)) {
            labels.set(label, point);
          }
        }
        return drawText.call(this, font, x, y, label, ...rest);
      };
      dispatchEvent(new Event('resize'));
    });
  }})()` });
  return browser;
}

function canvasPoint(browser, label) {
  return until(() => browser.evaluate((label) => window.canvasLabels.get(label), label),
    'Canvas did not paint ' + label);
}

async function click(browser, { x, y }) {
  for (const type of ['mousePressed', 'mouseReleased']) {
    await browser.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  }
}

async function tap(browser, { x, y }) {
  await browser.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await browser.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function key(browser, code, key, modifiers = 0) {
  for (const type of ['rawKeyDown', 'keyUp']) {
    await browser.send('Input.dispatchKeyEvent', { type, code, key, modifiers });
  }
}

async function pathIs(browser, path) {
  await until(() => browser.evaluate((path) => (new URLSearchParams(location.search).get('open') ?? '') === path, path),
    'The open path did not change to ' + JSON.stringify(path));
}

async function themeIs(browser, theme) {
  await until(() => browser.evaluate((theme) => localStorage.getItem('milk-fumo-theme') === theme, theme),
    'The theme did not change to ' + theme);
}

async function control(browser, role, name, selected) {
  return until(async () => {
    const { nodes } = await browser.send('Accessibility.getFullAXTree');
    return nodes.find((node) => !node.ignored && node.role?.value === role && name.test(node.name?.value ?? '')
      && (selected === undefined || node.properties?.some(({ name, value }) => name === 'selected' && value.value === selected)));
  }, `Chromium's accessibility tree has no ${role} named ${name}${selected === undefined ? '' : ' with selected=' + selected}`);
}

async function activate(browser, node) {
  const { object } = await browser.send('DOM.resolveNode', { backendNodeId: node.backendDOMNodeId });
  const { exceptionDetails } = await browser.send('Runtime.callFunctionOn', {
    objectId: object.objectId,
    functionDeclaration: 'function () { this.click(); }',
    userGesture: true,
  });
  assert.equal(exceptionDetails, undefined, 'The control exposed by the accessibility tree can be activated');
}

test('Desktop exposes named buttons while mouse, tile focus shortcuts and iframe focus still work', async (t) => {
  const browser = await openAppBrowser(t);
  if (!browser) return;

  const app = 'games/plug-run.exe';
  await browser.open('/?open=' + app, 1121, 721, 2);
  const originalWidth = await until(() => browser.evaluate(() => {
    const frame = document.querySelector('iframe');
    if (!frame?.contentWindow.location.pathname.startsWith('/content/')) return;
    return frame.getBoundingClientRect().width;
  }), 'The running app did not expose its iframe');
  await key(browser, 'Enter', 'Enter', 8);
  await pathIs(browser, 'games');
  const framePoint = await until(() => browser.evaluate((originalWidth) => {
    const frame = document.querySelector('iframe');
    const { x, y, width, height } = frame.getBoundingClientRect();
    if (!width || !height || width === originalWidth) return;
    frame.contentWindow.addEventListener('keydown', (event) => window.appKey = event.code);
    return { x: x + width / 2, y: y + height / 2 };
  }, originalWidth), 'Opening the catalog did not make room beside the app iframe');
  await click(browser, framePoint);
  await pathIs(browser, app);
  assert(await browser.evaluate(() => document.activeElement === document.querySelector('iframe')),
    'Clicking the running app passes focus into its iframe');
  await key(browser, 'ArrowRight', 'ArrowRight');
  assert.equal(await browser.evaluate(() => window.appKey), 'ArrowRight', 'The iframe receives ordinary keys');

  await browser.open('/', 1121, 721, 2);
  await click(browser, await canvasPoint(browser, 'Theme: Default (Shift+F2)'));
  await themeIs(browser, 'win-55');
  await key(browser, 'F2', 'F2', 8);
  await themeIs(browser, 'default');
  await key(browser, 'ArrowLeft', 'ArrowLeft', 8);
  await pathIs(browser, 'readme.md');
  await key(browser, 'ArrowRight', 'ArrowRight', 8);
  await pathIs(browser, '');
  await control(browser, 'button', /maximize|full\s*screen/i);
  const theme = await control(browser, 'button', /^Theme: Win-55$/);
  await activate(browser, theme);
  await themeIs(browser, 'win-55');
  await control(browser, 'button', /^Theme: Win-55$/);
});

test('Pocket exposes command buttons and tab selection by touch and accessible activation in both orientations', async (t) => {
  const browser = await openAppBrowser(t);
  if (!browser) return;

  for (const [width, height] of [[393, 852], [852, 393]]) {
    await browser.open('/', width, height, 3, true);
    await pathIs(browser, 'readme.md');
    await tap(browser, await canvasPoint(browser, 'ppmc'));
    await pathIs(browser, '');
    await tap(browser, await canvasPoint(browser, 'note'));
    await pathIs(browser, 'readme.md');

    const catalog = await control(browser, 'tab', /^ppmc$/i, false);
    await control(browser, 'tab', /^note$/i, true);
    await control(browser, 'button', /^Theme: Win-55$/);
    await activate(browser, catalog);
    await pathIs(browser, '');
    await control(browser, 'tab', /^ppmc$/i, true);
    await control(browser, 'tab', /^note$/i, false);
    await control(browser, 'button', /\bopen\b/i);
    const back = await control(browser, 'button', /\bback\b/i);
    await activate(browser, back);
    await pathIs(browser, 'readme.md');
    await control(browser, 'tab', /^note$/i, true);
  }
});

async function nativeKey(browser, key, windowsVirtualKeyCode, { text, modifiers } = {}) {
  const event = { code: key, key, windowsVirtualKeyCode, modifiers };
  await browser.send('Input.dispatchKeyEvent', { ...event, type: 'keyDown', text });
  await browser.send('Input.dispatchKeyEvent', { ...event, type: 'keyUp' });
}

async function pressEnter(browser, node) {
  await browser.send('DOM.focus', { backendNodeId: node.backendDOMNodeId });
  await nativeKey(browser, 'Enter', 13, { text: '\r' });
}

async function isCurrent(browser, node) {
  // Chromium's CDP tree does not include the aria-current property.
  const { object } = await browser.send('DOM.resolveNode', { backendNodeId: node.backendDOMNodeId });
  const { result } = await browser.send('Runtime.callFunctionOn', {
    objectId: object.objectId,
    functionDeclaration: "function () { return this.getAttribute('aria-current'); }",
    returnByValue: true,
  });
  return Boolean(result.value) && result.value !== 'false';
}

test('Desktop exposes audio playlist track names and moves the current state on keyboard selection', async (t) => {
  const browser = await openAppBrowser(t);
  if (!browser) return;

  const dir = 'music/ambient/';
  await browser.open('/?open=' + dir + 'track_01.mp3', 1121, 721, 2);
  await canvasPoint(browser, 'Stop');
  await key(browser, 'KeyS', 's');
  await click(browser, await canvasPoint(browser, 'track_02.mp3'));
  await pathIs(browser, dir + 'track_02.mp3');

  const first = await control(browser, 'button', /^track_01\.mp3$/i);
  const second = await control(browser, 'button', /^track_02\.mp3$/i);
  await until(async () => !await isCurrent(browser, first) && await isCurrent(browser, second),
    'The current track state did not follow pointer selection');
  assert.equal(await isCurrent(browser, first), false);
  assert.equal(await isCurrent(browser, second), true);
  await pressEnter(browser, first);
  await pathIs(browser, dir + 'track_01.mp3');
  await until(async () => await isCurrent(browser, first) && !await isCurrent(browser, second),
    'The current track state did not follow keyboard selection');
});

test('A Desktop note exposes the full name of a portfolio link and Enter opens the same destination as a click', async (t) => {
  const browser = await openAppBrowser(t);
  if (!browser) return;

  const destination = '/content/games/plug-run.exe/index.html';
  const markdown = '[Play the portfolio game](' + destination + ')';
  await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: '(' + ((body) => {
    if (self !== top) return;
    const fetchFile = window.fetch;
    window.fetch = (input, init) => input === '/content/about.md'
      ? Promise.resolve(new Response(body, { headers: { 'Content-Type': 'text/markdown' } }))
      : fetchFile(input, init);
  }).toString() + ')(' + JSON.stringify(markdown) + ')' });
  await browser.open('/?open=about.md', 1121, 721, 2);

  const href = await browser.evaluate((path) => new URL(path, location.origin).href, destination);
  const popup = () => until(async () => {
    const { targetInfos } = await browser.send('Target.getTargets');
    return targetInfos.find(({ type, url }) => type === 'page' && url === href);
  }, 'The portfolio link did not open ' + href);

  await click(browser, await canvasPoint(browser, 'portfolio'));
  const clicked = await popup();
  await browser.send('Target.closeTarget', { targetId: clicked.targetId });

  const link = await control(browser, 'link', /^play the portfolio game$/i);
  const { nodes } = await browser.send('Accessibility.getFullAXTree');
  assert.equal(nodes.filter((node) => !node.ignored && node.role?.value === 'link').length, 1,
    'The words of a Markdown link share one keyboard control');
  await pressEnter(browser, link);
  const opened = await popup();
  assert.notEqual(opened.targetId, clicked.targetId, 'Enter opens the destination in a new tab');
  await browser.send('Target.closeTarget', { targetId: opened.targetId });
});

async function focusedControl(browser) {
  const { nodes } = await browser.send('Accessibility.getFullAXTree');
  return nodes.find((node) => !node.ignored && node.role?.value !== 'RootWebArea'
    && node.properties?.some(({ name, value }) => name === 'focused' && value.value));
}

async function tabUntil(browser, check, limit, modifiers) {
  for (let i = 0; i < limit; i++) {
    await nativeKey(browser, 'Tab', 9, { modifiers });
    const result = await check();
    if (result) return result;
  }
}

test('Desktop folder navigation keeps keyboard focus in the refreshed catalog panel', async (t) => {
  const browser = await openAppBrowser(t);
  if (!browser) return;

  await browser.open('/', 1121, 721, 2);
  const games = await control(browser, 'button', /^games\/$/i);
  await pressEnter(browser, games);
  await pathIs(browser, 'games');
  await control(browser, 'button', /^plug-run\.exe$/i);

  const focus = await focusedControl(browser);
  const name = focus?.name?.value ?? '';
  assert.match(name, /^(?:parent folder|plug-run\.exe|(?:active |file |catalog )?panel\b.*|(?:folder )?\/?games)$/i,
    'Focus after entering games belongs to a refreshed row or the active panel');
});

test('Desktop canvas shortcuts remain reachable by keyboard alongside accessible controls', async (t) => {
  const browser = await openAppBrowser(t);
  if (!browser) return;

  await browser.open('/?open=games', 1121, 721, 2);
  await control(browser, 'button', /^parent folder$/i);
  const canvasFocused = () => browser.evaluate(() => document.activeElement instanceof HTMLCanvasElement);
  const reached = await tabUntil(browser, canvasFocused, 60);
  assert.ok(reached, 'Keyboard navigation reaches the Canvas for the existing shell shortcuts');

  await nativeKey(browser, 'Enter', 13, { text: '\r' });
  await pathIs(browser, '');
  await nativeKey(browser, 'Tab', 9);
  await pathIs(browser, 'games');
  assert.ok(await canvasFocused(), 'Plain Tab still switches the catalog panel while the Canvas has focus');

  const nativeFocus = await tabUntil(browser, async () => {
    const focus = await focusedControl(browser);
    return ['button', 'tab'].includes(focus?.role?.value);
  }, 60, 8);
  assert.ok(nativeFocus, 'Keyboard navigation can also reach the accessible controls');
});

test('Desktop video Full exposes playback controls in the keyboard focus order', async (t) => {
  const browser = await openAppBrowser(t);
  if (!browser) return;

  await browser.open('/?open=video/teaser.webm', 1121, 721, 2);
  await pressEnter(browser, await control(browser, 'button', /^stop$/i));
  const playName = /^play\/pause$/i;
  await control(browser, 'button', playName);
  await pressEnter(browser, await control(browser, 'button', /^fullscreen(?: video)?$/i));
  await until(() => browser.evaluate(() => Boolean(document.fullscreenElement)),
    'The keyboard command did not enter native fullscreen');
  await control(browser, 'button', /^Fullscreen$/);

  const play = await tabUntil(browser, async () => {
    const focus = await focusedControl(browser);
    return focus?.role.value === 'button' && playName.test(focus.name?.value);
  }, 12);
  assert.ok(play, 'Tab can focus the Play/Pause button while the video is fullscreen');
  await nativeKey(browser, 'Enter', 13, { text: '\r' });
  await until(async () => {
    const node = await control(browser, 'button', playName);
    return node.properties?.some(({ name, value }) => name === 'pressed' && value.value === 'true');
  }, 'Enter did not set Play/Pause to pressed');
});
