import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import { openBrowser } from './ui-baseline-browser.mjs';

test('rendering decisions use theme parameters instead of comparing theme names', async () => {
  const modules = new URL('../site/js/', import.meta.url);
  const files = (await readdir(modules)).filter((file) => file.endsWith('.js') && file !== 'theme.js');
  const comparisons = await Promise.all(files.map(async (file) => {
    const source = await readFile(new URL(file, modules), 'utf8');
    return source.split('\n').flatMap((line, i) => {
      if (line.trimStart().startsWith('//') || line.includes('setTheme(')) return [];
      return /\btheme\s*[!=]==?\s*['"](?:win-55|default)['"]/.test(line) ? [file + ':' + (i + 1)] : [];
    });
  }));
  assert.deepEqual(comparisons.flat(), [], 'drawing and layout should consume theme parameters');
});

test('screen composition leaves catalog control variants to widgets and owns Pocket audio fit', async () => {
  const screens = new URL('../site/js/', import.meta.url);
  const decisions = [
    ['pmc.js', /\bstyle\.catalog\.viewButton\b/, 'View uses one screen-level control'],
    ['pocket.js', /\bstyle\.catalog\.launcher\b/, 'ppmc uses one screen-level launcher'],
    ['pocket.js', /\bstyle\.media\.fitPocketAudio\b/, 'Pocket reserves playlist space in either theme'],
  ];
  const remaining = await Promise.all(decisions.map(async ([file, declaration, expectation]) => {
    const source = await readFile(new URL(file, screens), 'utf8');
    return declaration.test(source) ? file + ': ' + expectation : null;
  }));
  assert.deepEqual(remaining.filter(Boolean), [], 'screen composition still reads theme switches');
});

test('theme hierarchy in comparable Desktop and Pocket Canvas frames', { timeout: 30000 }, async (t) => {
  const chromium = process.env.CHROMIUM || 'chromium';
  try {
    execFileSync(chromium, ['--version']);
  } catch (error) {
    if (process.env.CHROMIUM || error.code !== 'ENOENT') throw error;
    t.skip('Chromium is required to sample Canvas frames');
    return;
  }
  const browser = await openBrowser(t, chromium);
  await browser.open('/', 1121, 721, 2);
  await browser.evaluate(async () => {
    const { Paint } = await import('/js/paint.js');
    const { Workspace } = await import('/js/workspace.js');
    const { PmcPane } = await import('/js/pmc.js');
    const { Pocket } = await import('/js/pocket.js');
    const { leaf, newLayout, split, titleRect } = await import('/js/layout.js');
    const { footBar, Hits, scrollbar } = await import('/js/widgets.js');
    const { win55FontReady } = await import('/js/font.js');
    const theme = await import('/js/theme.js');
    const { setTheme } = theme;
    await win55FontReady;

    class Frame extends Paint {
      labels = [];

      constructor(w, h) {
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        super(canvas.getContext('2d', { willReadFrequently: true }), 1);
      }

      color(x, y) {
        const { data } = this.ctx.getImageData(x, y, 1, 1);
        return '#' + Array.from(data.slice(0, 3), (value) => value.toString(16).padStart(2, '0')).join('');
      }

      text(font, x, y, label, ink, ...args) {
        if (label) {
          const middle = y + Math.floor(font.rows / 2);
          this.labels.push({ label, x, y: middle, ink: ink.toLowerCase(), background: this.color(x, middle) });
        }
        return super.text(font, x, y, label, ink, ...args);
      }

      label(match) {
        return this.labels.findLast(({ label }) => typeof match === 'string' ? label === match : match.test(label));
      }

      signature(r) {
        const { data } = this.ctx.getImageData(r.x, r.y, r.w, r.h);
        return data.reduce((sum, byte) => (sum * 31 + byte) >>> 0, 0);
      }
    }

    function tap(target, { x, y }) {
      target.pointerDown(x, y);
      target.pointerUp(x, y);
    }

    window.themeRoleScenes = {
      desktopFocus() {
        setTheme('win-55');
        const workspace = new Workspace(() => {}, { stub: {} });
        workspace.stub = null;
        workspace.L = newLayout(split('h', leaf(['left']), leaf(['right'])));
        workspace.panes.set('left', { label: 'Left', tab: 'Left', body: { draw() {} } });
        workspace.panes.set('right', { label: 'Right', tab: 'Right', body: { draw() {} } });
        workspace.setFocus('right');
        const sample = () => {
          const frame = new Frame(960, 540);
          workspace.render(frame, 960, 540);
          return workspace.tiles.map(({ r }) => ({
            title: frame.signature(titleRect(r)),
            rim: frame.color(r.x + Math.floor(r.w / 2), r.y - 1),
          }));
        };
        const before = sample();
        const { r } = workspace.tiles[0];
        tap(workspace, { x: r.x + r.w / 2, y: r.y + r.h / 2 });
        return { before, after: sample() };
      },

      async desktopHierarchy(theme) {
        setTheme(theme);
        const workspace = new Workspace(() => {}, { stub: {} });
        const catalog = new PmcPane(workspace, '');
        await Promise.all(catalog.panels.map((_, i) => catalog.reload(i, '')));
        const scene = new Frame(960, 540);
        catalog.draw(scene, { x: 10, y: 10, w: 940, h: 456 }, workspace.hits, true);
        footBar(scene, { x: 10, y: 480, w: 940, h: 14 }, 'File address', { state: 'done', share: 1 }, false);
        const control = scene.label('View');
        const edge = workspace.hits.find(control.x, control.y, 'click').r;
        // Read the flat fields at the labels, before the glyphs are painted.
        return {
          surface: scene.color(14, 14),
          well: scene.label('readme.md').background,
          control: control.background,
          controlEdge: scene.color(edge.x, edge.y + Math.floor(edge.h / 2)),
          status: scene.label(/^.+ \| total /),
          keyboard: scene.label('Keyboard: -'),
          address: scene.label('File address'),
        };
      },

      scrollbarStyles() {
        setTheme('win-55');
        const { scrollbar: appearance } = theme.style;
        const originalTrack = appearance.track;
        const sample = (trackHeight) => {
          const w = 14, h = trackHeight + 28;
          const r = { x: 0, y: 0, w, h };
          const changes = [];
          const draw = (total) => {
            const frame = new Frame(w, h);
            const hits = new Hits();
            const width = scrollbar(frame, hits, r, { top: 3, view: 5, total, onTop: (value) => changes.push(value) });
            return { frame, hits, width };
          };
          const { frame, hits, width } = draw(30);
          const plain = draw(5).frame;
          const pixels = frame.ctx.getImageData(0, 0, w, h).data;
          const empty = plain.ctx.getImageData(0, 0, w, h).data;
          // The difference from the empty scrollbar isolates the thumb from the track paint.
          const xs = [], ys = [];
          for (let i = 0; i < pixels.length; i += 4) {
            if (pixels.subarray(i, i + 4).some((value, channel) => value !== empty[i + channel])) {
              xs.push(i / 4 % w);
              ys.push(Math.floor(i / 4 / w));
            }
          }
          const thumb = xs.length ? [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] : null;
          const buttons = hits.list.filter(({ on }) => on.click);
          const arrows = buttons.map(({ r }) => frame.signature(r));
          const input = hits.list.map(({ r, on }) => ({ r, pressedFeedback: !!on.drawPressed }));
          buttons.forEach(({ on }) => on.click());
          const track = hits.find(7, 14, 'press');
          track.on.press(7, 14)(7, 14 + trackHeight / 2);
          return { width, changes, input, arrows, thumb, track: plain.color(7, 14 + Math.floor(trackHeight / 2)) };
        };

        const heights = [2, 5, 32];
        try {
          const before = heights.map(sample);
          appearance.track = null; // Use the alternate track paint while leaving the rest of the theme intact.
          return { before, after: heights.map(sample) };
        } finally {
          appearance.track = originalTrack;
        }
      },

      async pocketTabs(w, h) {
        setTheme('win-55');
        const pocket = new Pocket(() => {});
        await pocket.changeDir('');
        pocket.open('pmc');
        const sample = () => {
          const frame = new Frame(w, h);
          pocket.render(frame, w, h);
          return {
            note: frame.labels.findLast(({ label, y }) => label === 'note' && y > h - 20),
            catalog: frame.labels.find(({ label, y }) => label === 'ppmc' && y > h - 20),
            done: frame.labels.find(({ label }) => label === 'done'),
          };
        };
        const before = sample();
        tap(pocket, before.note);
        return { before, after: sample() };
      },
    };
  });

  await t.test('Win-55 tile focus follows the Desktop pointer', async () => {
    const { before: [left, right], after: [nextLeft, nextRight] } =
      await browser.evaluate(() => window.themeRoleScenes.desktopFocus());
    const changedTitle = left.title !== nextLeft.title && right.title !== nextRight.title;
    const movedRim = left.rim !== nextLeft.rim && right.rim !== nextRight.rim
      && left.rim === nextRight.rim && right.rim === nextLeft.rim;
    assert.ok(changedTitle || movedRim, 'the visual focus indicator follows the focused tile');
  });

  await t.test('Default retains its hint palette and Win-55 separates fields, controls and secondary status', async () => {
    const read = (theme) => browser.evaluate((name) => window.themeRoleScenes.desktopHierarchy(name), theme);
    const original = await read('default');
    assert.deepEqual([original.keyboard.ink, original.keyboard.background], ['#6c7086', '#3e4637']);

    const fresh = await read('win-55');
    assert.notEqual(fresh.surface, fresh.well, 'the catalog well is distinct from the main surface');
    assert.ok(fresh.control !== fresh.surface || fresh.controlEdge !== fresh.surface,
      'the View control is distinct from the main surface');
    assert.notEqual(fresh.keyboard.ink, fresh.address.ink, 'Keyboard status is secondary to the file address');
    assert.notEqual(fresh.status.ink, fresh.address.ink, 'catalog details use secondary status ink');
  });

  await t.test('changing only scrollbar track appearance preserves arrow and thumb geometry and input', async () => {
    const { before, after } = await browser.evaluate(() => window.themeRoleScenes.scrollbarStyles());
    assert.notEqual(before.at(-1).track, after.at(-1).track, 'the track appearance changes');
    assert.deepEqual(after.map(({ width, changes }) => ({ width, changes })),
      before.map(({ width, changes }) => ({ width, changes })), 'scrollbar width and commands are preserved');
    assert.deepEqual(after.map(({ track, width, changes, ...controls }) => controls),
      before.map(({ track, width, changes, ...controls }) => controls),
      'arrow pixels, pressed feedback, hit rectangles and thumb geometry stay independent of the track fill');
  });

  await t.test('Win-55 Pocket tab selection follows touch and stands apart from completed status', async () => {
    const statusColors = [];
    const activeColors = [];
    for (const [w, h] of [[240, 320], [320, 240]]) {
      const { before, after } = await browser.evaluate((w, h) => window.themeRoleScenes.pocketTabs(w, h), w, h);
      assert.notDeepEqual([before.note.ink, before.note.background], [after.note.ink, after.note.background]);
      assert.notDeepEqual([before.catalog.ink, before.catalog.background], [after.catalog.ink, after.catalog.background]);
      assert.equal(before.catalog.background, after.note.background, 'the selected treatment moves to Note');
      assert.equal(before.note.background, after.catalog.background, 'the old tab returns to the idle treatment');
      activeColors.push(before.catalog.background);
      statusColors.push(before.done.background);
    }
    assert.ok(activeColors.every((color, i) => color !== statusColors[i]),
      'completed status is distinct from the active Pocket tab in portrait and landscape');
  });
});
