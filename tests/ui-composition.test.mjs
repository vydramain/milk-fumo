import assert from 'node:assert/strict';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';

globalThis.document = {
  createElement: (tag) => tag === 'video'
    ? Object.assign(new EventTarget(), { paused: true, currentTime: 0, duration: 60, load() {} })
    : { getContext: () => ({ measureText: (s) => ({ width: [...s].length * 7 }) }) },
  fonts: { add() {} },
};
globalThis.FontFace = class {
  async load() { return this; }
};

const { Paint } = await import('../site/js/paint.js');
const { textWidth, uiFont, win55FontReady } = await import('../site/js/font.js');
const { Workspace } = await import('../site/js/workspace.js');
const { leaf, newLayout, split } = await import('../site/js/layout.js');
const { PmcPane } = await import('../site/js/pmc.js');
const { Pocket } = await import('../site/js/pocket.js');
const { Player } = await import('../site/js/media.js');
const { layout, parse } = await import('../site/js/markdown.js');
const { footBar, Hits } = await import('../site/js/widgets.js');
const { CONTROL_GAP } = await import('../site/js/metrics.js');
const themeModule = await import('../site/js/theme.js');
const { setTheme } = themeModule;
await win55FontReady;

const themes = ['default', 'win-55'];
const done = { state: 'done', share: 1 };
const longLabel = 'Long directory name '.repeat(40).trimEnd();
const right = (r) => r.x + r.w;
const bottom = (r) => r.y + r.h;
const middle = (r) => r.y + r.h / 2;

class Frame extends Paint {
  labels = [];
  boxes = [];
  bevels = [];
  fills = [];
  dithers = [];

  constructor(w, h) { super({ canvas: { width: w, height: h } }, 1); }
  fill(x, y, w, h, color) { this.fills.push({ x, y, w, h, color }); }
  dither(rect) { this.dithers.push(rect); }
  clip() {}
  unclip() {}
  bevel(r, width, raised) {
    this.boxes.push(r);
    this.bevels.push({ r, width, raised });
  }
  text(font, x, y, label, color, scale = 1) {
    if (label) this.labels.push({ label, x, y, w: textWidth(font, label, scale), h: font.rows * scale, color });
  }

  label(value) {
    const match = this.labels.findLast(({ label }) => typeof value === 'string' ? label === value : value.test(label));
    assert.ok(match, 'the frame shows ' + value);
    return match;
  }

  field(label, filter = () => true) {
    const field = this.boxes.findLast((r) => filter(r) && label.x >= r.x && label.x < right(r)
      && label.y >= r.y && label.y < bottom(r));
    assert.ok(field, label.label + ' starts inside its field');
    return field;
  }
}

function inside(parent, child, message) {
  assert.ok(child.w > 0 && child.h > 0 && child.x >= parent.x && child.y >= parent.y
    && right(child) <= right(parent) && bottom(child) <= bottom(parent), message);
}

function desktop(title = 'Note') {
  const workspace = new Workspace(() => {}, { stub: {}, toggleTheme() {} });
  workspace.stub = null;
  workspace.L = newLayout(split('h', leaf(['left']), leaf(['right'])));
  workspace.panes.set('left', { label: title, tab: 'Note', body: { draw() {} } });
  workspace.panes.set('right', { label: 'Files', tab: 'pmc', body: { draw() {} } });
  return workspace;
}

const openPocket = (entry) => {
  const pocket = new Pocket(() => {}, { stub: {}, toggleTheme() {} });
  pocket.stub = null;
  pocket.open('pmc');
  pocket.pmc.entries = [entry];
  pocket.pmc.dir = '';
  return pocket;
};

const catalogEntry = { name: 'example.txt', size: 120, date: '2020-01-01' };

for (const theme of themes) {
  for (const state of ['load', 'done', 'errr']) {
    test(`${theme} Desktop catalog has three separate full-height status fields in ${state}`, async (t) => {
      t.after(() => setTheme('default'));
      setTheme(theme);
      let respond;
      const pending = new Promise((resolve) => { respond = resolve; });
      t.mock.method(globalThis, 'fetch', async (url) => {
        if (url !== '/content/') return pending;
        const { name, size, date } = catalogEntry;
        return Response.json([{ name, type: 'file', size, mtime: date }]);
      });
      const workspace = desktop();
      const catalog = new PmcPane(workspace, '');
      await Promise.all(catalog.panels.map((_, i) => catalog.reload(i)));
      workspace.L.max = 'right';
      workspace.panes.get('right').body = catalog;
      const frame = new Frame(960, 540);

      const request = state === 'done' ? null : catalog.reload(1, 'catalog-status-' + theme + '-' + state);
      if (state === 'load') workspace.render(frame, 960, 540);
      if (request) {
        respond(new Response(null, { status: 503 }));
        await request;
      }
      if (state !== 'load') workspace.render(frame, 960, 540);

      const label = frame.label(state === 'done' ? /^example\.txt .* \| total / : /^\.\. \| up one level \| total /);
      const progressLabel = frame.label(state);
      const status = frame.field(label);
      const progress = frame.field(progressLabel);
      const date = state === 'done' ? frame.field(frame.label(catalogEntry.date))
        : frame.boxes.find((r) => r.x >= right(progress) && r.y === status.y);
      assert.ok(date, 'the row reserves a framed date field while no item date is available');
      inside(status, label, 'the status text fits inside its field');
      inside(progress, progressLabel, 'the progress label fits inside its frame');
      if (state === 'done') inside(date, frame.label(catalogEntry.date), 'the date fits inside its own field');

      assert.deepEqual({
        ordered: right(status) <= progress.x && right(progress) <= date.x,
        tops: [progress.y, date.y],
        bottoms: [bottom(progress), bottom(date)],
      }, {
        ordered: true,
        tops: [status.y, status.y],
        bottoms: [bottom(status), bottom(status)],
      }, 'status, progress and date have separate left-to-right frames with the same top and bottom edges');
    });
  }
}

const pocketCatalogSizes = [
  ['portrait', 240, 320],
  ['landscape', 320, 240],
];

test('Pocket catalog fits the full Desktop directory labels beside their filenames', (t) => {
  t.after(() => setTheme('default'));
  const folder = { name: longLabel, dir: true };
  const app = { name: 'demo.exe', dir: true };
  const pocket = openPocket(folder);
  pocket.pmc.dir = 'nested';
  pocket.pmc.entries = [folder, app];
  const expected = [
    ['..', 'UP--DIR'],
    [folder.name, 'SUB-DIR'],
    [app.name, 'APP-DIR'],
  ];
  const failures = [];

  for (const theme of themes) {
    setTheme(theme);
    for (const [orientation, w, h] of pocketCatalogSizes) {
      const frame = new Frame(w, h);
      pocket.render(frame, w, h);
      for (const [name, label] of expected) {
        const hit = pocket.hits.list.find(({ on }) => on.accessible?.id === 'row:nested/' + name);
        assert.ok(hit, theme + ' ' + orientation + ' renders the row for ' + label);
        const row = hit.r;
        const labels = frame.labels.filter(({ x, y }) => x >= row.x && x < right(row) && y >= row.y && y < bottom(row));
        const size = labels.at(-1);
        const filename = labels.at(-2);
        const context = theme + ' ' + orientation + ' ' + label;
        if (size?.label !== label) failures.push(context + ' is drawn as ' + JSON.stringify(size?.label));
        if (!size || right(size) > right(row) || bottom(size) > bottom(row)) failures.push(context + ' exceeds its row');
        if (!filename || !size || right(filename) > size.x) failures.push(context + ' overlaps the filename');
      }
    }
  }

  assert.deepEqual(failures, [], 'each directory label appears in full within its column');
});

test('Pocket catalog gives the loading indicator a separate full-height field', async (t) => {
  t.after(() => setTheme('default'));
  let respond;
  const pending = new Promise((resolve) => { respond = resolve; });
  t.mock.method(globalThis, 'fetch', (url) => {
    if (url === '/content/pocket-status/') return pending;
    assert.equal(url, '/content/pocket-status-error/');
    return Promise.resolve(new Response(null, { status: 503 }));
  });
  const pocket = openPocket(catalogEntry);
  const failures = [];

  function check(state, text) {
    for (const theme of themes) {
      setTheme(theme);
      for (const [orientation, w, h] of pocketCatalogSizes) {
        const frame = new Frame(w, h);
        pocket.render(frame, w, h);
        const statusLabel = frame.label(text);
        const progressLabel = frame.label(state);
        const status = frame.field(statusLabel);
        const progress = frame.field(progressLabel);
        const context = theme + ' ' + orientation + ' ' + state;
        inside(status, statusLabel, context + ' status text fits in its field');
        inside(progress, progressLabel, context + ' progress text fits in its field');
        if (right(status) > progress.x) failures.push(context + ' progress field overlaps the status text field');
        if (status.y !== progress.y || bottom(status) !== bottom(progress)) {
          failures.push(context + ' progress field is ' + progress.h + ' px high within a ' + status.h + ' px status row');
        }
      }
    }
  }

  const request = pocket.changeDir('pocket-status', catalogEntry.name);
  check('load', /^\.\. \| /);
  const { name, size, date } = catalogEntry;
  respond(Response.json([{ name, type: 'file', size, mtime: date }]));
  await request;
  check('done', /^example\.txt \| /);
  await pocket.changeDir('pocket-status-error');
  check('errr', /^\.\. \| /);

  assert.deepEqual(failures, [], 'the progress cell is always to the right and spans the full status row height');
});

test('Desktop PMC uses the Win-55 shortcut color and shows only actionable commands', (t) => {
  t.after(() => setTheme('default'));
  setTheme('win-55');
  const catalog = new PmcPane(desktop(), '');
  const frame = new Frame(480, 20);
  const hits = new Hits();
  catalog.keyBar(frame, hits, frame.bounds(), new Set());

  assert.deepEqual(hits.list.map(({ on }) => on.accessible.label), ['Open', 'View', 'Panel', 'Up']);
  assert.ok(frame.labels.every(({ label }) => label !== 'Letters' && label !== 'Search'));
  const key = frame.label('Enter');
  assert.equal(themeModule.C.keycap, '#B4B4B4');
  assert.ok(frame.fills.some((fill) => fill.color === themeModule.C.keycap
    && fill.x <= key.x && right(fill) >= right(key)));
});

test('narrow Default Desktop catalog shows a long path prefix within the toolbar field', async (t) => {
  setTheme('default');
  const dir = Array.from({ length: 8 }, (_, i) => 'archive/directory-with-a-long-name-' + (i + 1)).join('/');
  const path = '/' + dir + '/';
  t.mock.method(globalThis, 'fetch', async () => Response.json([]));
  const workspace = desktop();
  const catalog = new PmcPane(workspace, dir);
  await Promise.all(catalog.panels.map((_, i) => catalog.reload(i)));
  workspace.panes.get('right').body = catalog;
  const frame = new Frame(960, 540);
  workspace.render(frame, 960, 540);

  const viewButton = frame.labels.find(({ label }) => label === 'View');
  assert.ok(viewButton, 'the toolbar shows its View button');
  const view = frame.field(viewButton);
  const prefix = frame.labels.find(({ label, x, y }) => label.startsWith('/archive/')
    && x < view.x && y >= view.y && y < bottom(view));
  assert.ok(prefix, 'the toolbar shows the start of the path next to View');
  const field = frame.field(prefix);
  assert.ok(right(field) < view.x, 'the path field ends before View');
  assert.ok(path.startsWith(prefix.label), 'the toolbar preserves a prefix of the requested path');
  assert.ok(right(prefix) <= right(field),
    `the path advance ends at ${right(prefix)} outside the narrow toolbar field ending at ${right(field)}`);
});

test('foot panel aligns done and Keyboard on one row and contains both at a narrow width', (t) => {
  t.after(() => setTheme('default'));
  for (const theme of themes) {
    setTheme(theme);

    for (const w of [220, 126]) {
      const panel = { x: 8, y: 10, w, h: 14 };
      const frame = new Frame(240, 50);
      footBar(frame, panel, longLabel, done, true);

      const status = frame.label('done');
      const keyboard = frame.label(/^Keyboard/);
      const load = frame.field(status);
      const keyField = frame.field(keyboard);
      inside(panel, load, theme + ' progress bar stays in the foot panel at width ' + w);
      inside(panel, keyField, theme + ' Keyboard stays in the foot panel at width ' + w);
      inside(keyField, keyboard, theme + ' Keyboard text stays inside its field at width ' + w);
      assert.ok(keyField.x > right(load), theme + ' Keyboard and progress fields have a gap');
      assert.ok(Math.abs(middle(status) - middle(keyboard)) <= 0.5,
        theme + ' done and Keyboard are vertically aligned at width ' + w);
      for (const box of frame.boxes) inside(panel, box, theme + ' the foot panel draws only contained fields');
    }
  }
});

function drawDesktop(workspace) {
  const frame = new Frame(960, 540);
  workspace.render(frame, 960, 540);
  return frame;
}

function beginDesktopDrag(workspace, destination) {
  const title = drawDesktop(workspace).label('Note');
  workspace.pointerDown(title.x, title.y);
  workspace.pointerMove(title.x + 12, title.y);
  drawDesktop(workspace);
  const target = workspace.tiles.find(({ id }) => id === 'right').r;
  const { x, y } = destination(target);
  workspace.pointerMove(x, y);
  return () => workspace.pointerUp(x, y);
}

test('Desktop Shift+W leaves both tiles visible after keyboard movement', () => {
  const workspace = desktop();
  workspace.setFocus('left');
  drawDesktop(workspace);
  workspace.key({ code: 'ArrowRight', shiftKey: true, ctrlKey: true });
  drawDesktop(workspace);
  assert.deepEqual(workspace.tiles.map(({ id }) => id), ['right', 'left'],
    'Ctrl+Shift+Right moves the focused tile past its neighbor');
  const before = workspace.tiles;
  workspace.key({ code: 'KeyW', shiftKey: true });
  drawDesktop(workspace);
  assert.deepEqual(workspace.tiles, before, 'Shift+W leaves both tile rectangles in place');
});

test('Desktop title drag into the middle of another tile keeps both tiles visible', () => {
  const workspace = desktop();
  const drop = beginDesktopDrag(workspace, (r) => ({ x: r.x + r.w / 2, y: middle(r) }));
  drop();
  drawDesktop(workspace);
  assert.deepEqual(workspace.tiles.map(({ id }) => id).sort(), ['left', 'right'],
    'dropping in the middle does not merge the tiles');
});

test('Desktop title drag onto the bottom edge creates a separate tile below the target', () => {
  const workspace = desktop();
  const drop = beginDesktopDrag(workspace, (r) => ({ x: r.x + r.w / 2, y: bottom(r) - 10 }));
  drop();
  drawDesktop(workspace);
  assert.equal(workspace.tiles.length, 2, 'an edge drop keeps both tiles visible');
  const [upper, lower] = workspace.tiles;
  assert.deepEqual([upper.id, lower.id], ['right', 'left'], 'the dragged tile moves below its neighbor');
  assert.ok(lower.r.y >= bottom(upper.r), 'the moved tile has its own rectangle below the target');
});

test('Desktop excludes the Tabs command and tile tab controls from its drawing and input', () => {
  const workspace = desktop();
  const frame = drawDesktop(workspace);
  const painted = frame.labels.filter(({ label }) => /^(Tabs|Shift\+W|pmc)$/.test(label)).map(({ label }) => label);
  const controls = workspace.hits.list.flatMap(({ on: { accessible } }) =>
    accessible && (accessible.group || accessible.label === 'Tabs') ? [accessible.label] : []);
  assert.deepEqual({ painted, controls }, { painted: [], controls: [] },
    'Desktop has no grouping command or separate controls for selecting tile tabs');
});

test('Desktop tutorial and title drag hint omit grouping while teaching edge movement', () => {
  const workspace = desktop();
  const initialLabels = new Set(drawDesktop(workspace).labels.map(({ label }) => label));
  const drop = beginDesktopDrag(workspace, (r) => ({ x: r.x + r.w / 2, y: r.y + 2 }));
  const dragLabels = drawDesktop(workspace).labels.map(({ label }) => label).filter((label) => !initialLabels.has(label));
  drop();
  assert.ok(dragLabels.some((label) => /\bedge\b/i.test(label)), 'the drag hint still describes edge drops');
  const dragHint = dragLabels.filter((label) => /\bstack\b|\btabs?\b/i.test(label));
  const tutorial = layout(parse('{{actions}}'), 960).ops
    .map(({ s }) => s)
    .filter((label) => /^(stack|tabs?|W)$/i.test(label));
  assert.deepEqual({ dragHint, tutorial }, { dragHint: [], tutorial: [] },
    'the drag hint and tutorial only teach separate tile movement');
});

test('Desktop title keeps X and M aligned and reserves a gutter on both edges of a clipped title', (t) => {
  t.after(() => setTheme('default'));
  for (const theme of themes) {
    setTheme(theme);
    const workspace = desktop(longLabel);
    for (const max of [null, 'left']) {
      workspace.L.max = max;
      const frame = new Frame(960, 540);
      workspace.render(frame, 960, 540);

      const title = frame.label(/^Long directory name/);
      const tile = workspace.tiles[0].r;
      const control = (name) => {
        const ink = frame.labels.find(({ label, x, y }) => label === name && x >= tile.x && x < right(tile) && y >= tile.y && y < bottom(tile));
        assert.ok(ink, theme + ' shows ' + name + ' in the title bar');
        const target = workspace.hits.find(ink.x, ink.y, 'click');
        assert.ok(target, theme + ' ' + name + ' is clickable');
        const field = frame.field(ink);
        inside(tile, field, theme + ' ' + name + ' is inside the tile');
        assert.deepEqual(target.r, field, theme + ' ' + name + ' hit matches the drawn control');
        return field;
      };
      const close = control('X');
      const maximize = control('M');
      assert.deepEqual([close.y, close.w, close.h], [maximize.y, maximize.w, maximize.h], theme + ' X and M share a row and size');
      assert.equal(close.x - tile.x, right(tile) - right(maximize), theme + ' X and M share an inset from the tile edges');
      assert.ok(longLabel.startsWith(title.label) && title.label.length < longLabel.length, theme + ' a visible title prefix fits');
      assert.ok(title.x > right(close) && right(title) < maximize.x, theme + ' title has clearance from both X and M');
    }
  }
});

for (const theme of themes) {
  test(theme + ' vertical divider follows the pointer as the message row clears and opens', (t) => {
    t.after(() => setTheme('default'));
    setTheme(theme);
    const workspace = desktop();
    workspace.L = newLayout(split('v', leaf(['left']), leaf(['right'])));
    workspace.setFocus('left');
    const dividerY = () => bottom(workspace.tiles[0].r);
    const tileBottom = () => bottom(workspace.tiles[1].r);
    drawDesktop(workspace);
    const empty = tileBottom();

    workspace.key({ code: 'ArrowUp', shiftKey: true });
    drawDesktop(workspace).label('No tile in that direction.');
    const withMessage = tileBottom();
    const x = 480;
    const y = dividerY();
    workspace.pointerDown(x, y);
    drawDesktop(workspace);
    const pressed = dividerY();
    const cleared = tileBottom();

    workspace.pointerMove(x, y + 11);
    drawDesktop(workspace);
    const moved = dividerY();

    workspace.pointerMove(x, 530);
    drawDesktop(workspace).label(/^Minimum height of "Files"/);
    const clamped = dividerY();
    const withMinimum = tileBottom();
    workspace.pointerMove(x, 539);
    drawDesktop(workspace);
    const pushed = dividerY();

    workspace.pointerMove(x, y + 11);
    drawDesktop(workspace);
    const resumed = dividerY();
    const recovered = tileBottom();
    workspace.pointerUp(x, y + 11);

    assert.deepEqual({ pressed, moved, pushed, resumed },
      { pressed: y, moved: y + 11, pushed: clamped, resumed: y + 11 },
      'The divider stays under the pointer as messages clear or appear and holds at the tile minimum');
    assert.ok(withMessage < empty && withMinimum < empty, 'A drag message takes space from the tile area');
    assert.deepEqual([cleared, recovered], [empty, empty], 'The tile area expands again when each message clears');
  });

  test(theme + ' title drag leaves the message row outside the drop area', (t) => {
    t.after(() => setTheme('default'));
    setTheme(theme);
    const workspace = desktop();
    workspace.L = newLayout(split('v', leaf(['left']), leaf(['right'])));
    const title = drawDesktop(workspace).label('Note');
    const x = 480;
    const y = bottom(workspace.tiles[1].r) - 1;

    workspace.pointerDown(title.x, title.y);
    workspace.pointerMove(x, y);
    const frame = drawDesktop(workspace);
    frame.label(/\bedge\b/i);
    assert.ok(y >= bottom(workspace.tiles[1].r), 'The drag hint leaves the pointer below the lower tile');
    const previewsAtPointer = frame.dithers.filter((rect) =>
      x >= rect.x && x < right(rect) && y >= rect.y && y < bottom(rect)).length;
    workspace.pointerUp(x, y);
    drawDesktop(workspace);

    assert.deepEqual({ previewsAtPointer, tileOrder: workspace.tiles.map(({ id }) => id) },
      { previewsAtPointer: 0, tileOrder: ['left', 'right'] },
      'The message row shows no drop preview and releasing there leaves both tiles in place');
  });
}

test('Desktop bottom commands match the tile rails, painted hit rectangles and order in both themes', (t) => {
  t.after(() => setTheme('default'));
  for (const theme of themes) {
    const caption = theme === 'default' ? 'Theme: vgui2' : 'Theme: win-55';
    const order = ['Focus', 'Open', 'Move', 'Resize', 'Close', caption, 'Scale'];
    setTheme(theme);
    const workspace = desktop();
    for (const w of [960, 963, 971]) {
      const frame = new Frame(w, 540);
      workspace.render(frame, w, 540);
      const scale = workspace.hits.list.find(({ on }) => on.accessible?.label === 'Scale').r;
      const cells = workspace.hits.list.filter(({ r, on }) => r.y === scale.y && on.accessible)
        .sort((a, b) => a.r.x - b.r.x);
      assert.deepEqual(cells.map(({ on }) => on.accessible.label), order, theme + ' bottom row order');
      assert.equal(cells[0].r.x, workspace.tiles[0].r.x, theme + ' bottom controls start on the left tile edge');
      assert.equal(right(cells.at(-1).r), right(workspace.tiles.at(-1).r), theme + ' bottom controls end on the right tile edge');
      for (const { r, on } of cells) {
        assert.ok(frame.boxes.some((box) => box.x === r.x && box.y === r.y && box.w === r.w && box.h === r.h),
          theme + ' ' + on.accessible.label + ' hit matches its painted box at width ' + w);
      }
      const resize = cells[3].r;
      const onResize = ({ x, y }) => x >= resize.x && x < right(resize) && y >= resize.y && y < bottom(resize);
      const key = frame.labels.find((ink) => ink.label === 'Shift+R' && onResize(ink));
      const resizeLabel = frame.labels.find((ink) => ink.label === 'Resize' && onResize(ink));
      const background = frame.fills.find((fill) => fill.color === themeModule.C.keycap && onResize(fill)
        && fill.x <= key.x && right(fill) >= right(key));
      assert.ok(background, theme + ' draws the PMC shortcut background');
      const { width: border } = frame.bevels.find(({ r }) => r === resize);
      inside({ x: resize.x + border, y: resize.y + border, w: resize.w - 2 * border, h: resize.h - 2 * border },
        background, theme + ' keeps the shortcut background inside the button bevel');
      assert.equal(resizeLabel.x - right(background), textWidth(uiFont(), ' '),
        theme + ' separates the shortcut background and caption by one space');
      const button = cells.at(-2).r;
      const label = frame.label(caption);
      inside(button, label, theme + ' shows the Theme label within the button');
    }
  }
});

test('Desktop Theme uses the same rest and press styling as adjacent commands', (t) => {
  t.after(() => setTheme('default'));
  const errors = [];
  for (const theme of themes) {
    setTheme(theme);
    const caption = theme === 'default' ? 'Theme: vgui2' : 'Theme: win-55';
    const looks = (name, held) => {
      const workspace = desktop();
      workspace.L = newLayout(leaf(['left']));
      workspace.panes.delete('right');
      workspace.setFocus('left');
      const before = drawDesktop(workspace);
      const hit = workspace.hits.list.find(({ on }) => on.accessible?.label === name
        || (name === caption && on.accessible?.label === 'Theme: Win-55'));
      assert.ok(hit, theme + ' has a ' + name + ' control');
      const { r } = hit;
      if (held) workspace.pointerDown(r.x + r.w / 2, middle(r));
      const frame = held ? drawDesktop(workspace) : before;
      const matches = (rect) => rect.x === r.x && rect.y === r.y && rect.w === r.w && rect.h === r.h;
      const { width, raised } = frame.bevels.findLast(({ r }) => matches(r));
      const ink = frame.label(name === caption ? /^(?:vgui2|win-55|Theme: (?:vgui2|win-55|Default|Win-55))$/ : name);
      return { width, raised, fill: frame.fills.findLast(matches)?.color, ink: ink.color, inkY: ink.y - r.y };
    };
    const compare = (label, actual, expected) => {
      if (!isDeepStrictEqual(actual, expected)) errors.push({ theme, label, actual, expected });
    };
    const resting = looks(caption, false);
    const close = looks('Close', false);
    compare('bevel width', resting.width, close.width);
    compare('resting surface', resting, close);
    compare('pressed surface', looks(caption, true), looks('Close', true));
  }
  assert.deepEqual(errors, [], 'Theme and its neighbor paint the same command surfaces for the same state');
});

test('Pocket puts the compact theme button at the right title rail without a clock', (t) => {
  t.after(() => setTheme('default'));
  const pocket = openPocket(catalogEntry);
  for (const theme of themes) {
    setTheme(theme);
    const caption = theme === 'default' ? 'Theme: vgui2' : 'Theme: win-55';
    for (const [w, h] of [[240, 320], [320, 240]]) {
      const frame = new Frame(w, h);
      pocket.render(frame, w, h);
      const ink = frame.label(/^(?:vgui2|win-55|Theme: (?:vgui2|win-55|Default|Win-55))$/);
      const button = pocket.hits.find(ink.x, ink.y, 'click');
      assert.ok(button, 'the painted theme caption is tappable');
      inside(button.r, ink, 'the full caption fits inside the theme button');
      const title = frame.labels.find(({ label }) => label === 'ppmc');
      assert.ok(title && title.y >= button.r.y && bottom(title) <= bottom(button.r),
        'the theme button shares the title row');
      const controlsRight = right(frame.field(frame.label('Back')));
      const clockLabels = frame.labels.filter(({ label }) => /^\d{2}:\d{2}$/.test(label)).map(({ label }) => label);
      assert.deepEqual({
        caption: ink.label,
        accessibleName: button.accessible.label,
        right: right(button.r),
        clocks: clockLabels,
      }, { caption, accessibleName: caption, right: controlsRight, clocks: [] }, theme + ' at ' + w + '×' + h);
    }
  }
});

test('Pocket commands meet the content rails upright and beside the content after rotation', (t) => {
  t.after(() => setTheme('default'));
  for (const theme of themes) {
    setTheme(theme);
    const pocket = openPocket({ name: 'example.txt', size: 120 });
    for (const [w, h] of [[240, 320], [320, 240]]) {
      const frame = new Frame(w, h);
      pocket.render(frame, w, h);
      const hit = (label) => {
        const at = frame.label(label);
        const target = pocket.hits.find(at.x, at.y, 'click');
        assert.ok(target, theme + ' ' + label + ' can be tapped');
        return target.r;
      };
      const open = hit('Open');
      const back = hit('Back');

      const path = frame.field(frame.label('/'));
      if (w < h) {
        assert.equal(open.y, back.y, theme + ' upright catalog commands share a row');
        assert.equal(open.x, path.x, theme + ' upright commands start at the left content edge');
        assert.equal(right(back), right(path), theme + ' upright commands extend to the right content edge');
      } else {
        assert.equal(open.x, back.x, theme + ' rotated commands share a column');
        assert.equal(open.y, path.y, theme + ' rotated commands align to the top of the content');
        assert.equal(open.x - right(path), CONTROL_GAP, theme + ' leaves the standard gutter between content and controls');
      }
    }
  }
});

test('Desktop Full command panel aligns the position track and playback controls', (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 404 }));
  t.after(() => setTheme('default'));
  for (const theme of themes) {
    setTheme(theme);
    const workspace = desktop();
    const video = new Player(workspace, 'video', '', [{ name: 'clip.webm', size: 120 }], 0);
    workspace.panes.get('left').body = video;
    workspace.fullVideo = video;
    workspace.panelUntil = Infinity;
    const frame = new Frame(960, 540);
    workspace.render(frame, 960, 540);

    const seek = workspace.hits.list.find(({ on }) => on.press)?.r;
    const controls = workspace.hits.list.filter(({ on }) => on.click).map(({ r }) => r);
    assert.ok(seek && controls.length > 1, theme + ' Full shows an interactive seek track and playback commands');
    assert.ok(bottom(seek) < controls[0].y, theme + ' commands are below the track');
    assert.equal(controls[0].x, seek.x, theme + ' track and commands start on the same line');
    assert.equal(Math.max(...controls.map(right)), right(seek), theme + ' track and commands end on the same line');
  }
});
