import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { openBrowser, until } from './ui-baseline-browser.mjs';

const themes = ['default', 'win-55'];
const bottom = (r) => r.y + r.h;
const right = (r) => r.x + r.w;
const contains = (outer, inner) => outer.x <= inner.x && outer.y <= inner.y
  && right(inner) <= right(outer) && bottom(inner) <= bottom(outer);

async function observeScenes(t, firstTrack = '') {
  const chromium = process.env.CHROMIUM || 'chromium';
  try {
    execFileSync(chromium, ['--version']);
  } catch (error) {
    if (process.env.CHROMIUM || error.code !== 'ENOENT') throw error;
    t.skip('Chromium is required to compare rendered screen composition');
    return;
  }
  const browser = await openBrowser(t, chromium);
  await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${(firstTrack) => {
    if (self !== top) return;
    const app = location.pathname === '/';
    const moduleBase = app ? '/js/' : '/site/js/';
    const params = new URLSearchParams(location.search);
    const theme = params.get('layoutTheme');
    if (app && theme) localStorage.setItem('milk-fumo-theme', theme);
    if (app && firstTrack && params.get('open') === 'music/ambient/' + firstTrack) {
      const fetch = window.fetch.bind(window);
      window.fetch = (input, ...options) => {
        const { pathname } = new URL(input, location.href);
        if (pathname === '/content/music/ambient/') {
          return Promise.resolve(Response.json([firstTrack, '02 Second.mp3', '03 Third.mp3'].map((name) =>
            ({ name, type: 'file', size: 100, mtime: '2020-01-01' }))));
        }
        return fetch(input, ...options);
      };
    }

    document.addEventListener('DOMContentLoaded', async () => {
      const [{ Paint }, { PmcPane }, { Pocket }, { Player }, { textWidth, win55FontReady }] =
        await Promise.all(['paint', 'pmc', 'pocket', 'media', 'font'].map((name) => import(moduleBase + name + '.js')));
      await win55FontReady;
      const scenes = new WeakMap();
      const active = new WeakMap();
      const text = Paint.prototype.text;
      Paint.prototype.text = function (font, x, y, label, color, scale = 1) {
        const scene = active.get(this);
        if (scene) scene.labels.push({ label, x, y, w: textWidth(font, label, scale), h: font.rows * scale });
        return text.call(this, font, x, y, label, color, scale);
      };
      const bevel = Paint.prototype.bevel;
      Paint.prototype.bevel = function (r, ...args) {
        active.get(this)?.frames.push({ ...r });
        return bevel.call(this, r, ...args);
      };

      for (const [Class, method, name] of [[PmcPane, 'draw', 'catalog'],
        [Player, 'draw', 'player'], [Pocket, 'render', 'pocket']]) {
        const draw = Class.prototype[method];
        Class.prototype[method] = function (paint, ...args) {
          const previous = active.get(paint);
          const scene = { labels: [], frames: [], canvas: paint.bounds() };
          active.set(paint, scene);
          const before = name === 'pocket' ? 0 : args[1].list.length;
          const result = draw.call(this, paint, ...args);
          const hits = name === 'pocket' ? this.hits : args[1];
          scene.controls = hits.list.slice(before).filter(({ accessible, on }) => accessible || on.click).map((hit) => {
            const { r, accessible: { id = '', label } = {} } = hit;
            const corners = [[r.x + 0.1, r.y + 0.1], [r.x + r.w - 0.1, r.y + r.h - 0.1]];
            return { id, label, r, clickable: Boolean(hit.on.click),
              ownsCorners: corners.every(([x, y]) => hits.find(x, y, 'click') === hit) };
          });
          if (previous) active.set(paint, previous);
          else active.delete(paint);
          const canvas = paint.ctx.canvas;
          const saved = scenes.get(canvas) || {};
          saved[name] = scene;
          scenes.set(canvas, saved);
          return result;
        };
      }

      window.readComposition = (selector, kind) => scenes.get(document.querySelector(selector))?.[kind];
      dispatchEvent(new Event('resize'));
      for (const canvas of document.querySelectorAll('.stage canvas')) canvas.dispatchEvent(new PointerEvent('pointerup'));
    });
  }})(${JSON.stringify(firstTrack)})` });
  return browser;
}

function readScene(browser, selector, kind, id) {
  return until(async () => {
    const shot = await browser.evaluate((selector, kind) => window.readComposition?.(selector, kind), selector, kind);
    if (shot?.controls.some((control) => control.id.endsWith(id))) return shot;
  }, selector + ' did not draw ' + id).catch(async (error) => {
    const state = await browser.evaluate((selector, kind) => ({
      title: document.title, url: location.href,
      labels: window.readComposition?.(selector, kind)?.labels.map(({ label }) => label),
    }), selector, kind);
    throw new Error(error.message + ' ' + JSON.stringify(state), { cause: error });
  });
}

function control(scene, id) {
  const items = scene.controls.filter((item) => item.id.endsWith(':' + id));
  assert.equal(items.length, 1, 'one hit for ' + id);
  return items[0];
}

function rows(controls) {
  const groups = new Map();
  for (const item of controls.toSorted((a, b) => a.r.y - b.r.y || a.r.x - b.r.x)) {
    if (!groups.has(item.r.y)) groups.set(item.r.y, []);
    groups.get(item.r.y).push(/^(Play|Pause)$/.test(item.label) ? 'Playback' : item.label);
  }
  return [...groups.values()];
}

function trackActions(scene, inPlaylist) {
  return scene.controls.filter(({ id, r, clickable, ownsCorners }) =>
    id.includes(':track:') && clickable && ownsCorners && contains(scene.canvas, r) && inPlaylist(r))
    .sort((a, b) => a.r.y - b.r.y)
    .map(({ id }) => id.split(':track:')[1]);
}

function desktopView(scene) {
  const view = control(scene, 'View');
  const label = scene.labels.find((item) => item.label === 'View');
  assert.ok(label && contains(view.r, label), 'View caption fits its current themed button');
  assert.ok(scene.frames.some((r) => contains(r, view.r) && contains(view.r, r)),
    'the painted View frame matches the hit rectangle');
  assert.ok(view.clickable && view.ownsCorners, 'View owns the inside edges of its painted button');
  const path = scene.labels.find(({ label, y }) => label.startsWith('/') && y < bottom(view.r));
  assert.ok(path && path.y >= view.r.y && right(path) < view.r.x, 'View sits immediately after the path in the toolbar');
  assert.ok(scene.controls.filter(({ id }) => /:panel:[01]$/.test(id)).every(({ r }) => r.y >= bottom(view.r)),
    'the panels start below the catalog toolbar');
}

function desktopPlayer(scene) {
  const playback = scene.controls.filter(({ id }) => id.includes(':key:'));
  const transport = playback[1]?.label;
  assert.match(transport, /^(Play|Pause)$/);
  assert.deepEqual(playback.map(({ label }) => label), ['Prev', transport, 'Stop', 'Next', 'Mute', 'Seek', 'Volume']);
  const position = control(scene, 'position');
  for (const { r, ownsCorners } of playback) {
    assert.ok(contains(scene.canvas, r) && r.y >= bottom(position.r) && ownsCorners,
      'each playback command owns its current hit rectangle below Position');
  }
  const commandsTop = Math.min(...playback.map(({ r }) => r.y));
  return {
    commands: rows(playback),
    tracks: trackActions(scene, (r) => r.y >= bottom(position.r) && bottom(r) <= commandsTop),
  };
}

test('Desktop playback keeps its command rows and View stays in the toolbar on site and stand', { timeout: 45000 }, async (t) => {
  const browser = await observeScenes(t);
  if (!browser) return;
  const frames = {};
  for (const theme of themes) {
    await browser.open('/docs/design-system/?net=fast&theme=' + theme, 1200, 740, 1);
    desktopView(await readScene(browser, '[data-demo=pmc] canvas', 'catalog', ':View'));
    const stand = desktopPlayer(await readScene(browser, '[data-demo=pmc-audio] canvas', 'player', ':position'));

    await browser.open('/?open=music/ambient/&layoutTheme=' + theme, 1200, 740, 1);
    desktopView(await readScene(browser, '#screen', 'catalog', ':View'));
    // Opening the catalog beside the player constrains its command area at this viewport width.
    await browser.open('/?open=music/ambient/track_01.mp3&layoutTheme=' + theme, 1240, 740, 1);
    await readScene(browser, '#screen', 'player', ':position');
    await browser.evaluate(() => document.querySelector('#screen').focus());
    for (const type of ['rawKeyDown', 'keyUp']) {
      await browser.send('Input.dispatchKeyEvent', { type, code: 'Enter', key: 'Enter', modifiers: 8 });
    }
    desktopView(await readScene(browser, '#screen', 'catalog', ':View'));
    const site = desktopPlayer(await readScene(browser, '#screen', 'player', ':position'));
    frames[theme] = { stand, site };
  }
  for (const entry of ['stand', 'site']) {
    assert.deepEqual(frames['win-55'][entry].commands, frames.default[entry].commands,
      'the same Desktop commands share the same rows in both themes');
  }
  await t.test('Desktop quick-view stand keeps the same selectable tracks in both themes', () => {
    const { tracks } = frames.default.stand;
    assert.ok(tracks.length >= 2, 'the Desktop playlist keeps at least two selectable tracks');
    assert.deepEqual(frames['win-55'].stand.tracks, tracks);
  });
});

function pocketPlayer(scene) {
  const title = scene.labels.findLast(({ label }) => label === 'ppmc');
  const painted = scene.frames.findLast((r) => title && contains(r, title));
  assert.ok(painted, 'ppmc is painted in a launcher cell');
  const launchers = scene.controls.filter(({ r, clickable }) => clickable && contains(r, painted));
  assert.equal(launchers.length, 1, 'one tap target covers the painted ppmc launcher');
  const [launcher] = launchers;
  assert.ok(launcher.ownsCorners, 'the launcher owns the inside edges of its padded tap area');

  const position = scene.controls.find(({ id }) => id.endsWith(':position'));
  const playback = scene.controls.filter(({ id }) => id.includes(':key:'));
  const transport = playback[1]?.label;
  assert.match(transport, /^(Play|Pause)$/);
  assert.deepEqual(playback.map(({ label }) => label), ['Prev', transport, 'Stop', 'Next', 'Mute', 'Back']);
  for (const { r, ownsCorners } of playback) {
    assert.ok(contains(scene.canvas, r) && ownsCorners, 'each playback command owns its current hit rectangle');
    assert.ok((!position || right(position.r) < r.x) && r.x === playback[0].r.x, 'landscape commands stay in the right column');
  }
  assert.ok(launcher.r.y >= bottom(playback.at(-1).r), 'ppmc stays in the bottom strip below the command column');

  const playlist = scene.labels.find(({ label }) => label.startsWith('Playlist:'));
  const headerFits = Boolean(position && playlist && playlist.y >= bottom(position.r) && bottom(playlist) <= scene.canvas.h);
  const tracks = headerFits ? trackActions(scene, (r) => r.y >= bottom(playlist) && bottom(r) < launcher.r.y) : [];
  return { fits: tracks.length >= 2, tracks };
}

test('Pocket audio reserves room for the playlist above the launcher on site and stand', { timeout: 45000 }, async (t) => {
  const name = '01 ' + 'Long title with many words '.repeat(5).trimEnd() + '.mp3';
  const browser = await observeScenes(t, name);
  if (!browser) return;
  const frames = {};
  for (const theme of themes) {
    await browser.open('/docs/pocket-design-system/?net=fast&theme=' + theme, 1200, 740, 1);
    const stand = pocketPlayer(await readScene(browser, '#s-player-turned canvas', 'pocket', ':position'));
    await browser.open('/?open=music/ambient/' + encodeURIComponent(name) + '&layoutTheme=' + theme, 320, 240, 1, true);
    const site = pocketPlayer(await readScene(browser, '#screen', 'pocket', ':key:Back'));
    frames[theme] = { stand, site };
  }
  for (const entry of ['stand', 'site']) {
    for (const theme of themes) {
      assert.ok(frames[theme][entry].fits,
        entry + ' ' + theme + ' playlist header and at least two tappable tracks fit below Position');
    }
  }
  await t.test('compact Pocket app keeps all three selectable tracks in both themes', async () => {
    const tracks = ['track_01.mp3', 'track_02.mp3', 'track_03.ogg'].map((file) => 'music/ambient/' + file);
    const [first, , third] = tracks;
    const actual = {};
    for (const theme of themes) {
      await browser.open('/?open=' + first + '&layoutTheme=' + theme, 320, 240, 1, true);
      const scene = await readScene(browser, '#screen', 'pocket', ':key:Back');
      const visible = pocketPlayer(scene).tracks;
      let selected = null;
      if (visible.includes(third)) {
        const { r } = control(scene, 'track:' + third);
        const point = await browser.evaluate((hit, layout) => {
          const canvas = document.querySelector('#screen').getBoundingClientRect();
          return {
            x: canvas.left + (hit.x + hit.w / 2) * canvas.width / layout.w,
            y: canvas.top + (hit.y + hit.h / 2) * canvas.height / layout.h,
          };
        }, r, scene.canvas);
        await browser.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
        await browser.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        selected = await until(() => browser.evaluate((path) => {
          const open = new URLSearchParams(location.search).get('open');
          return open === path && open;
        }, third), theme + ' did not select the third track after the tap');
      }
      actual[theme] = { visible, selected };
    }
    assert.deepEqual(actual, Object.fromEntries(themes.map((theme) => [theme, { visible: tracks, selected: third }])),
      'both themes expose each stock track in playlist order and accept a tap on the third');
  });
});
