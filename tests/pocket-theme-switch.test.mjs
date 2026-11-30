import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { openBrowser, until } from './ui-baseline-browser.mjs';

const chromium = process.env.CHROMIUM || 'chromium';
const path = 'video/teaser.webm';
const themeLabel = /^(?:vgui2|win-55|Theme: (?:vgui2|win-55|Default|Win-55))$/;

async function control(browser, name) {
  return until(() => browser.evaluate((name) => {
    const node = [...document.querySelectorAll('#canvas-controls button[aria-label]')]
      .find((button) => new RegExp(name).test(button.getAttribute('aria-label')));
    if (!node) return;
    const { x, y, width, height } = node.getBoundingClientRect();
    if (width && height) return { x: x + width / 2, y: y + height / 2 };
  }, name.source), 'Missing Pocket control ' + name);
}

async function tap(browser, label) {
  const point = await control(browser, label);
  await browser.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  await browser.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

function session(browser) {
  return browser.evaluate((themeLabel) => {
    const video = document.querySelector('video');
    const themeButton = [...document.querySelectorAll('#canvas-controls button')]
      .find((button) => new RegExp(themeLabel).test(button.getAttribute('aria-label')));
    const position = document.querySelector('#canvas-controls input[aria-label="Position"]');
    return {
      theme: localStorage.getItem('milk-fumo-theme') || 'default',
      caption: themeButton?.getAttribute('aria-label'),
      tiles: [...document.querySelectorAll('#canvas-controls [role="tab"]')].map((tab) =>
        [tab.getAttribute('aria-label'), tab.getAttribute('aria-selected')]),
      file: new URLSearchParams(location.search).get('open'),
      sameVideo: video === window.sessionVideo,
      source: video && new URL(video.currentSrc).pathname,
      playing: video && !video.paused,
      time: video?.currentTime,
      position: position?.getAttribute('aria-valuetext'),
    };
  }, themeLabel.source);
}

for (const [orientation, w, h] of [['portrait', 393, 852], ['landscape', 852, 393]]) {
  test('Pocket ' + orientation + ' switches theme during playback and keeps the open video session', { timeout: 30000 }, async (t) => {
    try {
      execFileSync(chromium, ['--version']);
    } catch (error) {
      if (process.env.CHROMIUM || error.code !== 'ENOENT') throw error;
      t.skip('Chromium is required for the Pocket theme switch checks');
      return;
    }
    const browser = await openBrowser(t, chromium);
    await browser.open('/?open=' + path, w, h, 3, true);
    await tap(browser, /^Open ppmc$/);
    await tap(browser, /^video$/i);
    await until(() => browser.evaluate(async () => {
      const video = document.querySelector('video');
      if (!video || video.readyState < 2) return;
      window.sessionVideo = video;
      // Keep the short example playing for the entire pair of switches.
      video.playbackRate = 0.25;
      await new Promise((resolve) => {
        video.addEventListener('seeked', resolve, { once: true });
        video.currentTime = 1.25;
      });
      await video.play();
      return true;
    }), 'The video did not load and begin playback');

    const before = await session(browser);
    assert.equal(before.file, path);
    assert.deepEqual(before.tiles, [['video', 'true'], ['ppmc', 'false']]);
    assert.equal(before.playing, true);
    const captions = [];
    for (const [theme, caption] of [['win-55', 'Theme: win-55'], ['default', 'Theme: vgui2']]) {
      await tap(browser, themeLabel);
      await until(async () => (await session(browser)).theme === theme, 'One tap did not select ' + theme);
      // The stored theme changes before the Canvas and its accessible controls render.
      await browser.evaluate(() => new Promise((painted) => requestAnimationFrame(() => requestAnimationFrame(painted))));
      const after = await session(browser);
      assert.deepEqual(after.tiles, before.tiles, theme + ' keeps both tiles and selects the same one');
      assert.equal(after.file, before.file);
      assert.equal(after.source, before.source);
      assert.equal(after.sameVideo, true);
      assert.equal(after.playing, true);
      assert.ok(after.time >= before.time && after.time < before.time + 1, 'video continues from its previous position');
      assert.match(after.position, /^\d{2}:\d{2} of \d{2}:\d{2}$/, 'player still reports position and duration');
      await until(async () => (await session(browser)).time > after.time, 'Playback stopped advancing after switching to ' + theme);
      captions.push({ actual: after.caption, expected: caption });
    }
    assert.deepEqual(captions.map(({ actual }) => actual), captions.map(({ expected }) => expected),
      'one tap changes the current theme caption in both directions');
  });
}
