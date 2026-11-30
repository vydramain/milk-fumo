import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { openBrowser, until } from './ui-baseline-browser.mjs';

const chromium = process.env.CHROMIUM || 'chromium';
const portrait = { width: 393, height: 852, type: 'portraitPrimary', angle: 0 };
const landscape = { width: 852, height: 393, type: 'landscapePrimary', angle: 90 };
const otherLandscape = { ...landscape, type: 'landscapeSecondary', angle: 270 };
const dpr = 2.625;
const videoPath = 'video/teaser.webm';
const appPath = 'games/plug-run.exe';

function painted(browser) {
  return browser.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}

async function rotate(browser, { width, height, type, angle }) {
  await browser.send('Emulation.setDeviceMetricsOverride', {
    width, height, screenWidth: width, screenHeight: height, deviceScaleFactor: dpr, mobile: true,
    screenOrientation: { type, angle },
  });
  await painted(browser);
}

function scene(browser) {
  return browser.evaluate(() => {
    const canvas = document.querySelector('#screen');
    const rect = (node) => {
      if (!node) return null;
      const { left, top, right, bottom } = node.getBoundingClientRect();
      return [left, top, right, bottom];
    };
    const nodes = [...document.querySelectorAll('#canvas-controls button, #canvas-controls input, #canvas-controls a')];
    const name = (node) => node?.getAttribute('aria-label');
    const controls = Object.fromEntries(nodes.map((node) => [name(node), rect(node)]));
    const tabs = nodes.filter((node) => node.getAttribute('role') === 'tab');
    const video = document.querySelector('video');
    const frame = document.querySelector('iframe');
    return {
      viewport: [visualViewport.width, visualViewport.height, visualViewport.scale],
      orientation: screen.orientation.angle,
      canvas: [canvas.width, canvas.height],
      canvasRect: rect(canvas),
      controls,
      tabs: tabs.map(name),
      active: name(tabs.find((node) => node.getAttribute('aria-selected') === 'true')),
      row: nodes.find((node) => node.getAttribute('aria-current') === 'true')?.getAttribute('aria-label'),
      path: new URLSearchParams(location.search).get('open'),
      playing: video ? !video.paused : null,
      position: video?.currentTime,
      sameVideo: video === window.rotationVideo,
      videoRect: rect(video),
      videoSource: video?.currentSrc ? new URL(video.currentSrc).pathname : null,
      sameApp: frame?.contentDocument === window.rotationApp,
      appRect: rect(frame),
      frames: frame?.contentWindow.n,
    };
  });
}

async function tap(browser, label) {
  const point = await until(() => browser.evaluate((label) => {
    const node = [...document.querySelectorAll('#canvas-controls [aria-label]')]
      .find((element) => element.getAttribute('aria-label') === label);
    if (!node) return;
    const { x, y, width, height } = node.getBoundingClientRect();
    if (width > 0 && height > 0) return { x: x + width / 2, y: y + height / 2 };
  }, label), 'No Pocket control for ' + label);
  await browser.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  await browser.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await painted(browser);
}

function fitted(state, { width, height }, overlay) {
  const inside = (rect) => {
    if (!rect) return false;
    const [left, top, right, bottom] = rect;
    return left >= 0 && top >= 0 && right > left && bottom > top && right <= width + 1 && bottom <= height + 1;
  };
  const [visibleWidth, visibleHeight, scale] = state.viewport;
  const failures = {};
  if (Math.abs(visibleWidth - width) > 1 || Math.abs(visibleHeight - height) > 1 || scale !== 1) {
    failures.viewport = state.viewport;
  }
  const [left, top, right, bottom] = state.canvasRect;
  if (state.canvas[0] !== Math.round(width * dpr) || state.canvas[1] !== Math.round(height * dpr)
    || Math.abs(left) > 1 || Math.abs(top) > 1 || Math.abs(right - width) > 1 || Math.abs(bottom - height) > 1) {
    failures.canvas = state.canvas;
    failures.canvasRect = state.canvasRect;
  }
  const outside = Object.entries(state.controls).filter(([, rect]) => !inside(rect)).map(([name]) => name);
  if (outside.length) failures.outsideControls = outside;
  if (overlay && !inside(state[overlay])) failures[overlay] = state[overlay];
  return Object.keys(failures).length ? failures : null;
}

for (const [theme, caption] of [['default', 'Theme: vgui2'], ['win-55', 'Theme: win-55']]) {
  test('Pocket keeps its tiles, controls and sessions across repeated rotations in ' + caption, { timeout: 60000 }, async (t) => {
    try {
      execFileSync(chromium, ['--version']);
    } catch (error) {
      if (process.env.CHROMIUM || error.code !== 'ENOENT') throw error;
      t.skip('Chromium is required for Pocket rotation');
      return;
    }
    const browser = await openBrowser(t, chromium);
    await browser.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `if (self === top) localStorage.setItem('milk-fumo-theme', ${JSON.stringify(theme)});`,
    });
    await browser.open('/?open=' + videoPath, portrait.width, portrait.height, dpr, true);
    await until(() => browser.evaluate(() => document.querySelector('video')?.readyState >= 2),
      'The video did not load');
    await browser.evaluate(() => {
      window.rotationVideo = document.querySelector('video');
      window.rotationVideo.playbackRate = 0.25;
    });
    for (const label of ['Open ppmc', 'Back', 'games/', 'games/', 'plug-run.exe', 'plug-run.exe']) {
      await tap(browser, label);
    }
    await until(() => browser.evaluate(() => document.querySelector('iframe')?.contentWindow.n > 0),
      'The demo app did not start');
    await browser.evaluate(() => { window.rotationApp = document.querySelector('iframe').contentDocument; });

    const layouts = {};
    const paths = { video: videoPath, app: appPath, ppmc: 'games' };
    await rotate(browser, otherLandscape);
    for (const [tile, overlay] of [['video', 'videoRect'], ['app', 'appRect'], ['ppmc']]) {
      if ((await scene(browser)).active !== tile) await tap(browser, tile);
      if (tile === 'video') {
        await browser.evaluate(async () => {
          window.rotationVideo.currentTime = 0.5;
          await window.rotationVideo.play();
        });
        await until(async () => (await scene(browser)).position > 0.5, 'Video did not advance before rotation');
      }
      for (const size of [portrait, landscape, portrait, otherLandscape]) {
        const before = await scene(browser);
        await rotate(browser, size);
        const after = await scene(browser);
        assert.equal(after.orientation, size.angle);
        assert.deepEqual(after.tabs, ['video', 'ppmc', 'app']);
        assert.equal(after.active, tile);
        assert.equal(after.path, paths[tile]);
        assert.ok(after.controls[caption], 'Rotation kept the current theme');
        assert.equal(after.sameVideo, true);
        assert.equal(after.videoSource, '/content/' + videoPath);
        assert.equal(after.playing, before.playing);
        assert.ok(after.playing ? after.position >= before.position : after.position === before.position,
          'Rotation kept playback at its current position');
        assert.equal(after.sameApp, true, 'Rotation kept the running app document');
        assert.ok(after.frames >= before.frames, 'Rotation kept the app frame counter');
        if (tile === 'ppmc') assert.equal(after.row, 'plug-run.exe', 'Rotation kept the selected catalog row');

        const geometry = fitted(after, size, overlay);
        if (geometry) {
          layouts[`${tile} at ${size.angle}° from ${before.orientation}°`] = geometry;
          continue;
        }
        if (tile === 'video') {
          await tap(browser, after.playing ? 'Pause' : 'Play');
          assert.equal((await scene(browser)).playing, !after.playing, 'The rotated transport responded to touch');
        } else if (tile === 'app') {
          await until(async () => (await scene(browser)).frames > before.frames, 'The rotated app stopped running');
          await tap(browser, 'ppmc');
          assert.equal((await scene(browser)).active, 'ppmc');
          await tap(browser, 'app');
          const resumed = await scene(browser);
          assert.equal(resumed.active, 'app');
          assert.equal(resumed.sameApp, true, 'Touching the tabs preserved the app session');
        } else {
          await tap(browser, 'Up');
          assert.equal((await scene(browser)).row, 'Parent folder');
          await tap(browser, 'Down');
          assert.equal((await scene(browser)).row, 'plug-run.exe', 'The rotated catalog responded to touch');
        }
      }
      if (tile === 'video' && (await scene(browser)).playing) await tap(browser, 'Pause');
    }
    assert.deepEqual(layouts, {}, 'Pocket canvas, overlays and accessible controls fit the visible viewport after each turn');
  });
}
