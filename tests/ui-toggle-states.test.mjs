import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { openBrowser, until } from './ui-baseline-browser.mjs';

const chromium = process.env.CHROMIUM || 'chromium';
const video = '/?open=video/teaser.webm';
const audio = '/?open=music/ambient/track_01.mp3';
const play = /^(?:Play(?:\/Pause)?|Pause)$/;
const stoppedPlay = { name: 'Play', momentary: true };
const activePause = { name: 'Pause', momentary: true };
const mute = /^(Mute|Unmute)$/;
const muteName = { name: 'Mute' };
const momentary = { momentary: true };

async function openShell(t, path, { theme = 'default', viewport = [1121, 721, 2], mobile = false } = {}) {
  try {
    execFileSync(chromium, ['--version']);
  } catch (error) {
    if (process.env.CHROMIUM || error.code !== 'ENOENT') throw error;
    t.skip('Chromium is required for the control state checks');
    return;
  }
  const browser = await openBrowser(t, chromium);
  await browser.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `if (self === top) {
      localStorage.setItem('milk-fumo-theme', ${JSON.stringify(theme)});
      window.findToggleTestControl = ${findControl};
    }`,
  });
  await browser.open(path, ...viewport, mobile);
  return browser;
}

function findControl(label, index) {
  const buttons = document.querySelectorAll('#canvas-controls button[aria-label]');
  return [...buttons].filter((button) => new RegExp(label).test(button.getAttribute('aria-label')))[index];
}

async function control(browser, label, index = 0) {
  return until(() => browser.evaluate((label, index) => {
    const button = window.findToggleTestControl(label, index);
    if (!button) return;
    const { x, y, width, height } = button.getBoundingClientRect();
    if (width && height) return { x: x + width / 2, y: y + height / 2 };
  }, label.source, index), 'No button named ' + label + ' at index ' + index);
}

async function state(browser, label, { index, painted }) {
  await control(browser, label, index);
  return browser.evaluate(async (label, index, painted) => {
    const { C, style } = await import('/js/theme.js');
    await new Promise((ready) => requestAnimationFrame(() => requestAnimationFrame(ready)));
    const button = window.findToggleTestControl(label, index);
    if (!button) return null;
    const result = { name: button.getAttribute('aria-label'), ariaPressed: button.getAttribute('aria-pressed') };
    if (!painted) return result;
    const canvas = document.querySelector('#screen');
    const ctx = canvas.getContext('2d');
    const { left, top } = canvas.getBoundingClientRect();
    const r = button.getBoundingClientRect();
    const x = Math.round((r.left + r.width / 2 - left) * devicePixelRatio);
    const y = Math.round((r.top - top) * devicePixelRatio);
    const hex = [...ctx.getImageData(x, y, 1, 1).data].slice(0, 3)
      .map((channel) => channel.toString(16).padStart(2, '0')).join('');
    const color = '#' + hex.toUpperCase();
    result.bevel = color === C.hi.toUpperCase() ? 'raised' : color === style.bevel.shadow.toUpperCase() ? 'sunken' : color;
    return result;
  }, label.source, index, painted);
}

async function key(browser, code, key, modifiers = 0) {
  for (const type of ['rawKeyDown', 'keyUp']) {
    await browser.send('Input.dispatchKeyEvent', { type, code, key, modifiers });
  }
}

async function mouse(browser, label, index = 0) {
  const point = await control(browser, label, index);
  for (const type of ['mousePressed', 'mouseReleased']) {
    await browser.send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
  }
}

async function enter(browser, label, index = 0) {
  await control(browser, label, index);
  await browser.evaluate((label, index) => window.findToggleTestControl(label, index).focus(),
    label.source, index);
  const event = { code: 'Enter', key: 'Enter', windowsVirtualKeyCode: 13 };
  await browser.send('Input.dispatchKeyEvent', { ...event, type: 'keyDown', text: '\r' });
  await browser.send('Input.dispatchKeyEvent', { ...event, type: 'keyUp' });
  await browser.evaluate(() => document.querySelector('#screen').focus());
}

async function touch(browser, label, held) {
  const point = await control(browser, label);
  await browser.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  if (held) await held();
  await browser.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

function checkControls(browser) {
  const mismatches = [];
  return {
    async check(label, pressed, description, { index = 0, name, painted = true, momentary = false } = {}) {
      const actual = await state(browser, label, { index, painted });
      const expected = { ariaPressed: momentary ? null : String(pressed) };
      if (painted) expected.bevel = pressed ? 'sunken' : 'raised';
      if (name) expected.name = name;
      if (Object.entries(expected).some(([key, value]) => actual?.[key] !== value)) {
        mismatches.push(description + ': got ' + JSON.stringify(actual) + ', expected ' + JSON.stringify(expected));
      }
    },
    done() { assert.deepEqual(mismatches, [], 'The painted bevel and accessible state must follow the control'); },
  };
}

for (const theme of ['default', 'win-55']) {
  test('Desktop video Mute and Loop stay pressed and transport commands are momentary in ' + theme, async (t) => {
    const browser = await openShell(t, video, { theme, viewport: [1121, 721, 1.5] });
    if (!browser) return;
    const { check, done } = checkControls(browser);

    await check(mute, false, 'initial Mute', muteName);
    await key(browser, 'KeyM', 'm');
    await check(mute, true, 'Mute after releasing M', muteName);
    await mouse(browser, mute);
    await check(mute, false, 'Mute after clicking', muteName);

    const loop = /^Loop$/;
    await check(loop, false, 'initial Loop');
    await mouse(browser, loop);
    await check(loop, true, 'Loop after releasing the mouse');
    await enter(browser, loop);
    await check(loop, false, 'Loop after keyboard activation of its accessible button');
    await key(browser, 'KeyL', 'l');
    await check(loop, true, 'Loop after releasing L');

    await mouse(browser, /^Stop$/);
    await check(play, false, 'Play after Stop', stoppedPlay);
    await enter(browser, play);
    await check(play, false, 'Play after activating its accessible button', activePause);
    await key(browser, 'Space', ' ');
    await check(play, false, 'Playback after pressing Space to pause', stoppedPlay);

    const stop = /^Stop$/;
    const point = await control(browser, stop);
    await check(stop, false, 'Stop before pressing', momentary);
    await browser.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
    await check(stop, true, 'Stop before releasing the mouse', momentary);
    await browser.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
    await check(stop, false, 'Stop after releasing the mouse', momentary);
    done();
  });

  test('Desktop synchronizes both View buttons and its custom workspace mode controls in ' + theme, async (t) => {
    const browser = await openShell(t, '/', { theme });
    if (!browser) return;
    const { check, done } = checkControls(browser);

    const resize = /^Resize$/;
    const move = /^Move$/;
    await check(resize, false, 'initial Resize');
    await key(browser, 'KeyR', 'R', 8);
    await check(resize, true, 'Resize after releasing Shift+R');
    await key(browser, 'Escape', 'Escape');
    await check(resize, false, 'Resize after Escape');

    await check(move, false, 'initial Move');
    await mouse(browser, move);
    await check(move, true, 'Move after clicking');
    await key(browser, 'Enter', 'Enter');
    await check(move, false, 'Move after Enter');

    const maximize = /^(Maximize|Restore) note$/;
    const maximizeName = { name: 'Maximize note' };
    await check(maximize, false, 'initial note Maximize', maximizeName);
    await mouse(browser, maximize);
    await check(maximize, true, 'note Maximize after clicking', maximizeName);
    await key(browser, 'KeyF', 'F', 8);
    await check(maximize, false, 'note Maximize after Shift+F restores the layout', maximizeName);

    const view = /^View$/;
    await mouse(browser, /^readme\.md$/);
    async function views(pressed, step) {
      await check(view, pressed, 'View toolbar ' + step);
      await check(view, pressed, 'View F3 cell ' + step, { index: 1 });
    }
    await views(false, 'before opening');
    await key(browser, 'F3', 'F3');
    await views(true, 'after releasing F3');
    await enter(browser, view);
    await views(false, 'after activating the accessible View toolbar button');
    await mouse(browser, view, 1);
    await views(true, 'after clicking the View cell');
    await key(browser, 'Escape', 'Escape');
    await views(false, 'after Escape');
    done();
  });
}

for (const [path, viewport, theme] of [
  [audio, [393, 852, 3], 'default'],
  [video, [852, 393, 2.625], 'win-55'],
]) {
  test('Pocket keeps Mute pressed and transport commands momentary in ' + theme, async (t) => {
    const browser = await openShell(t, path, { theme, viewport, mobile: true });
    if (!browser) return;
    const { check, done } = checkControls(browser);
    await check(mute, false, 'initial Mute', muteName);
    await touch(browser, mute);
    await check(mute, true, 'Mute after tapping', muteName);
    await enter(browser, mute);
    await check(mute, false, 'Mute after activating the accessible button', muteName);
    await touch(browser, /^Stop$/);
    await check(play, false, 'Play after Stop', stoppedPlay);
    await touch(browser, play);
    await check(play, false, 'Play after tapping', activePause);

    const stop = /^Stop$/;
    await check(stop, false, 'Stop before tapping', momentary);
    await touch(browser, stop, () => check(stop, true, 'Stop before lifting the finger', momentary));
    await check(stop, false, 'Stop after lifting the finger', momentary);
    await check(play, false, 'Play after releasing Stop', stoppedPlay);

    if (path === video) {
      const full = /^Full$/;
      await touch(browser, mute);
      await touch(browser, full);
      await until(() => browser.evaluate(() => Boolean(document.fullscreenElement)), 'Touch did not enter fullscreen');
      const exit = /^Exit fullscreen$/;
      await check(exit, false, 'Pocket Exit fullscreen command', { ...momentary, painted: false });
      await touch(browser, exit);
      await until(() => browser.evaluate(() => !document.fullscreenElement), 'Touch did not exit fullscreen');
      await control(browser, full);
      await check(mute, true, 'Mute after exiting Full', muteName);
    }
    done();
  });
}

for (const mobile of [false, true]) {
  test((mobile ? 'Pocket' : 'Desktop') + ' releases the theme button after pointer and keyboard activation', async (t) => {
    const browser = await openShell(t, '/', {
      mobile, viewport: mobile ? [393, 852, 3] : [1121, 721, 2],
    });
    if (!browser) return;
    const { check, done } = checkControls(browser);
    const theme = /^(?:vgui2|win-55|Theme: (?:vgui2|win-55|Default|Win-55))$/;
    await check(theme, false, 'Default theme', { ...momentary, name: 'Theme: vgui2' });
    await (mobile ? touch : mouse)(browser, theme);
    await check(theme, false, 'Win-55 after pointer release', { ...momentary, name: 'Theme: win-55' });
    await enter(browser, theme);
    await check(theme, false, 'Default after keyboard activation', { ...momentary, name: 'Theme: vgui2' });
    done();
  });
}

test('Desktop video Full reports fullscreen for the visible command and resets on native exit', async (t) => {
  const browser = await openShell(t, video);
  if (!browser) return;
  const { check, done } = checkControls(browser);
  const full = /^(?:Fullscreen|Exit fullscreen)$/;
  const fullName = { name: 'Fullscreen' };
  const title = /^Fullscreen video$/;
  const titleName = { name: 'Fullscreen video' };
  await check(title, false, 'initial video title Full', titleName);
  await check(full, false, 'initial video Full', fullName);
  await mouse(browser, title);
  await until(() => browser.evaluate(() => Boolean(document.fullscreenElement)), 'Video did not enter fullscreen');
  await until(() => browser.evaluate((label) => !window.findToggleTestControl(label, 0), play.source),
    'The fullscreen transport panel did not hide');
  await check(full, true, 'fullscreen fallback when the transport panel is hidden', { ...fullName, painted: false });
  await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 100, y: 100 });
  await check(full, true, 'video Full after clicking the title button', fullName);

  await browser.evaluate(() => document.exitFullscreen());
  await check(full, false, 'video Full after native exit', fullName);
  await check(title, false, 'video title Full after native exit', titleName);
  await key(browser, 'KeyF', 'F', 8);
  await until(() => browser.evaluate(() => Boolean(document.fullscreenElement)), 'Shift+F did not enter fullscreen');
  await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 101, y: 100 });
  await check(full, true, 'video Full after Shift+F', fullName);
  await enter(browser, full);
  await check(full, false, 'video Full after activating the accessible exit button', fullName);
  done();
});

test('Desktop Stop is pressed only while Space is held on its accessible button', async (t) => {
  const browser = await openShell(t, video);
  if (!browser) return;
  const { check, done } = checkControls(browser);
  const stop = /^Stop$/;
  await mouse(browser, stop);
  await enter(browser, play);
  await check(play, false, 'Playing before focusing Stop', activePause);
  await browser.evaluate((label) => window.findToggleTestControl(label, 0).focus(), stop.source);
  const space = { code: 'Space', key: ' ', windowsVirtualKeyCode: 32 };
  await check(stop, false, 'Stop before pressing Space', momentary);
  await browser.send('Input.dispatchKeyEvent', { ...space, type: 'keyDown', text: ' ' });
  await check(stop, true, 'Stop while Space is held', momentary);
  await check(play, false, 'Still playing while Space is held on Stop', activePause);
  await browser.send('Input.dispatchKeyEvent', { ...space, type: 'keyUp' });
  await check(stop, false, 'Stop after Space is released', momentary);
  await check(play, false, 'Playback stops after Space is released', stoppedPlay);
  done();
});

test('Desktop app Full keeps the title button name across native fullscreen changes', async (t) => {
  const browser = await openShell(t, '/?open=games/plug-run.exe');
  if (!browser) return;
  const { check, done } = checkControls(browser);
  const title = /^(?:Fullscreen|Exit fullscreen) plug-run\.exe$/;
  const titleName = { name: 'Fullscreen plug-run.exe' };
  const full = /^Fullscreen$/;
  await check(title, false, 'initial app title Full', titleName);
  await check(full, false, 'initial app Full cell');
  await mouse(browser, title);
  await until(() => browser.evaluate(() => document.fullscreenElement instanceof HTMLIFrameElement),
    'App did not enter native fullscreen');
  await check(title, true, 'app title Full while fullscreen', titleName);
  await check(full, true, 'app Full cell while fullscreen');
  await browser.evaluate(() => document.exitFullscreen());
  await check(title, false, 'app title Full after native exit', titleName);
  await check(full, false, 'app Full cell after native exit');
  done();
});
