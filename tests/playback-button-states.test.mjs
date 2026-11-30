import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { openBrowser, until } from './ui-baseline-browser.mjs';

const chromium = process.env.CHROMIUM || 'chromium';
const files = { audio: 'music/ambient/track_01.mp3', video: 'video/teaser.webm' };
const play = /^(?:Play|Pause|Play\/Pause)$/;
const mute = /^(?:Mute|Unmute)$/;
const portrait = [393, 852, 3];
const landscape = [852, 393, 2.625];
const desktop = [1121, 721, 1.5];

async function openPlayerBrowser(t, theme) {
  try {
    execFileSync(chromium, ['--version']);
  } catch (error) {
    if (process.env.CHROMIUM || error.code !== 'ENOENT') throw error;
    t.skip('Chromium is required for playback button checks');
    return;
  }
  const browser = await openBrowser(t, chromium);
  await browser.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(${(theme) => {
      if (self !== top || location.pathname !== '/') return;
      localStorage.setItem('milk-fumo-theme', theme);
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function (...args) {
        window.playbackElement = this;
        return play.apply(this, args);
      };
    }})(${JSON.stringify(theme)})`,
  });
  return browser;
}

async function openPlayer(browser, kind, viewport, mobile) {
  await browser.open('/?open=' + files[kind], ...viewport, mobile);
  await until(() => browser.evaluate((tag) => {
    const media = window.playbackElement;
    return media?.localName === tag && !media.paused && media.readyState >= 2;
  }, kind), kind + ' did not start playing the demo file');
  await browser.evaluate(async () => {
    // These demo files are three seconds long. Slow them down while keeping real playback.
    window.playbackElement.playbackRate = 0.25;
    const { Paint } = await import('/js/paint.js');
    const drawText = Paint.prototype.text;
    const frames = new WeakMap();
    Paint.prototype.text = function (font, x, y, label, ...args) {
      if (this.ctx.canvas.id === 'screen') {
        if (!frames.has(this)) {
          window.playbackLabels = [];
          frames.set(this, window.playbackLabels);
        }
        frames.get(this).push(label);
      }
      return drawText.call(this, font, x, y, label, ...args);
    };
    dispatchEvent(new Event('resize'));
  });
}

async function buttonState(browser, label) {
  return until(() => browser.evaluate(async (label) => {
    const { C, style } = await import('/js/theme.js');
    await new Promise((ready) => requestAnimationFrame(() => requestAnimationFrame(ready)));
    const pattern = new RegExp(label);
    const nameOf = (button) => button.getAttribute('aria-label');
    const button = [...document.querySelectorAll('#canvas-controls button[aria-label]')]
      .find((button) => pattern.test(nameOf(button)));
    const caption = window.playbackLabels?.find((text) => pattern.test(text));
    if (!button || !caption) return;
    const { left, top, width, height } = button.getBoundingClientRect();
    const canvas = document.querySelector('#screen');
    const ctx = canvas.getContext('2d');
    const canvasRect = canvas.getBoundingClientRect();
    const x = Math.round((left + width / 2 - canvasRect.left) * devicePixelRatio);
    const y = Math.round((top - canvasRect.top) * devicePixelRatio);
    const hex = [...ctx.getImageData(x, y, 1, 1).data].slice(0, 3)
      .map((channel) => channel.toString(16).padStart(2, '0')).join('');
    const edge = '#' + hex.toUpperCase();
    const media = window.playbackElement;
    return {
      face: {
        caption, name: nameOf(button), pressed: button.getAttribute('aria-pressed'),
        bevel: edge === C.hi.toUpperCase() ? 'raised' : edge === style.bevel.shadow.toUpperCase() ? 'sunken' : edge,
      },
      media: { paused: media.paused, muted: media.muted, position: media.currentTime },
      point: { x: left + width / 2, y: top + height / 2 },
    };
  }, label.source), 'No visible Canvas and HTML button for ' + label);
}

function pointer(browser, mobile, down, point) {
  if (mobile) {
    return browser.send('Input.dispatchTouchEvent', {
      type: down ? 'touchStart' : 'touchEnd', touchPoints: down ? [point] : [],
    });
  }
  return browser.send('Input.dispatchMouseEvent', {
    type: down ? 'mousePressed' : 'mouseReleased', ...point, button: 'left', clickCount: 1,
  });
}

const face = (caption, bevel, pressed = null) => ({ caption, name: caption, bevel, pressed });

for (const theme of ['default', 'win-55']) {
  test('Playback buttons in ' + theme, async (t) => {
    const browser = await openPlayerBrowser(t, theme);
    if (!browser) return;
    for (const kind of Object.keys(files)) {
      for (const [mode, mobile, viewports] of [
        ['Desktop', false, [['desktop', desktop]]],
        ['Pocket', true, [['portrait', portrait], ['landscape', landscape]]],
      ]) {
        await t.test(`${mode} ${kind} Pause acts only on pointer release`, async () => {
          const actual = {};
          const expected = {};
          for (const [orientation, viewport] of viewports) {
            await openPlayer(browser, kind, viewport, mobile);
            const before = await until(async () => {
              const state = await buttonState(browser, play);
              return state.media.position > 0.05 && state;
            }, 'Playback did not advance before pressing Pause');
            await pointer(browser, mobile, true, before.point);
            const held = await until(async () => {
              const state = await buttonState(browser, play);
              return (state.media.paused || state.media.position > before.media.position + 0.02) && state;
            }, 'Playback stopped advancing while Pause was held');
            await pointer(browser, mobile, false, before.point);
            const after = await buttonState(browser, play);
            const settled = await buttonState(browser, play);

            actual[orientation] = {
              before: before.face, held: held.face, after: after.face,
              playingBefore: !before.media.paused,
              advancesWhileHeld: !held.media.paused && held.media.position > before.media.position,
              pausesAtCurrentPosition: after.media.paused && after.media.position >= held.media.position
                && settled.media.position === after.media.position,
            };
            expected[orientation] = {
              before: face('Pause', 'raised'), held: face('Pause', 'sunken'), after: face('Play', 'raised'),
              playingBefore: true, advancesWhileHeld: true, pausesAtCurrentPosition: true,
            };
          }
          assert.deepEqual(actual, expected, 'Pause must stay momentary and play through the hold until release');
        });
      }

      await t.test(`Pocket ${kind} Mute keeps its label and follows the sound`, async () => {
        const actual = {};
        const expected = {};
        for (const [orientation, viewport] of [['portrait', portrait], ['landscape', landscape]]) {
          await openPlayer(browser, kind, viewport, true);
          const before = await buttonState(browser, mute);
          await pointer(browser, true, true, before.point);
          await pointer(browser, true, false, before.point);
          const muted = await buttonState(browser, mute);
          await pointer(browser, true, true, muted.point);
          await pointer(browser, true, false, muted.point);
          const unmuted = await buttonState(browser, mute);

          actual[orientation] = [before, muted, unmuted].map(({ face, media }) => ({ face, muted: media.muted }));
          expected[orientation] = [
            { face: face('Mute', 'raised', 'false'), muted: false },
            { face: face('Mute', 'sunken', 'true'), muted: true },
            { face: face('Mute', 'raised', 'false'), muted: false },
          ];
        }
        assert.deepEqual(actual, expected, 'The Mute caption and accessible name must stay stable as the sound toggles');
      });
    }
  });
}
