import assert from 'node:assert/strict';
import test from 'node:test';
import * as catalog from '../site/js/catalog.js';

function folderState() {
  assert.equal(typeof catalog.FolderState, 'function', 'Desktop and Pocket need a shared folder state that works without Canvas');
  return new catalog.FolderState();
}

function listing(name) {
  return Response.json([{ name, type: 'file', size: 4, mtime: '2026-01-01' }]);
}

function pendingListings(t) {
  const pending = new Map();
  t.mock.method(globalThis, 'fetch', (url) => {
    if (url.endsWith('.md')) return Promise.resolve(new Response('Note'));
    assert.ok(!pending.has(url), 'the pending listing can be reused for ' + url);
    return new Promise((resolve) => pending.set(url, resolve));
  });
  return (dir, response) => {
    const url = '/content/' + dir + '/';
    const resolve = pending.get(url);
    assert.ok(resolve, 'missing listing request for ' + url);
    pending.delete(url);
    resolve(response);
  };
}

test('a late listing cannot replace the newest folder', async (t) => {
  const state = folderState();
  const respond = pendingListings(t);
  const older = state.open('catalog-older');
  const newest = state.open('catalog-newest');
  assert.equal(state.dir, 'catalog-newest');
  assert.equal(state.entries, null);
  assert.equal(state.error, false);

  respond('catalog-newest', listing('current.txt'));
  assert.equal(await newest, true);
  respond('catalog-older', listing('obsolete.txt'));
  assert.equal(await older, false);
  assert.equal(state.dir, 'catalog-newest');
  assert.deepEqual(state.entries.map((entry) => entry.name), ['current.txt']);
  assert.equal(state.error, false);
});

test('a late failure cannot replace the newest folder listing', async (t) => {
  const state = folderState();
  const respond = pendingListings(t);
  const older = state.open('catalog-old-error');
  const newest = state.open('catalog-after-error');

  respond('catalog-after-error', listing('current.txt'));
  assert.equal(await newest, true);
  respond('catalog-old-error', new Response(null, { status: 404 }));
  assert.equal(await older, false);
  assert.equal(state.dir, 'catalog-after-error');
  assert.deepEqual(state.entries.map((entry) => entry.name), ['current.txt']);
  assert.equal(state.error, false);
});

test('the latest failure stays on the requested path and can be retried', async (t) => {
  const state = folderState();
  const respond = pendingListings(t);
  const previous = state.open('catalog-previous');
  respond('catalog-previous', listing('previous.txt'));
  assert.equal(await previous, true);

  const older = state.open('catalog-before-failure');
  const failure = state.open('catalog-requested/missing');
  assert.equal(state.dir, 'catalog-requested/missing');
  assert.equal(state.entries, null);
  assert.equal(state.error, false);

  respond('catalog-requested/missing', new Response(null, { status: 403 }));
  assert.equal(await failure, true);
  respond('catalog-before-failure', listing('obsolete.txt'));
  assert.equal(await older, false);
  assert.equal(state.dir, 'catalog-requested/missing');
  assert.deepEqual(state.entries, []);
  assert.equal(state.error, true);

  const retry = state.open('catalog-requested/missing');
  assert.equal(state.entries, null);
  assert.equal(state.error, false);
  respond('catalog-requested/missing', listing('recovered.txt'));
  assert.equal(await retry, true);
  assert.deepEqual(state.entries.map((entry) => entry.name), ['recovered.txt']);
});

function mockFontSetup(t) {
  globalThis.document = { createElement: () => ({ getContext: () => ({}) }) };
  t.after(() => { delete globalThis.document; });
}

test('Desktop discards an earlier reload even when revisiting the same pending folder', async (t) => {
  mockFontSetup(t);
  const { PmcPane } = await import('../site/js/pmc.js');
  const respond = pendingListings(t);
  const pane = new PmcPane({ requestDraw() {} }, 'catalog-desktop-start');
  respond('catalog-desktop-start', listing('start.txt'));

  pane.changeDir(0, 'catalog-desktop-repeat');
  const older = pane.reload(0);
  pane.changeDir(0, 'catalog-desktop-between');
  pane.changeDir(0, 'catalog-desktop-repeat');
  const newest = pane.reload(0);

  respond('catalog-desktop-repeat', listing('current.txt'));
  respond('catalog-desktop-between', listing('obsolete.txt'));
  assert.equal(await newest, true);
  assert.equal(await older, false, 'an earlier load cannot apply after navigation away and back');
  assert.equal(pane.address, 'catalog-desktop-repeat');
});

test('Pocket keeps the newest folder active when an older file navigation completes', async (t) => {
  mockFontSetup(t);
  const { Pocket } = await import('../site/js/pocket.js');
  const respond = pendingListings(t);
  const pocket = new Pocket(() => {}, { stub: {} });
  pocket.stub = null;

  const older = pocket.go('catalog-pocket-old/same.md');
  const newest = pocket.go('catalog-pocket-current/');
  respond('catalog-pocket-current', listing('same.md'));
  await newest;
  respond('catalog-pocket-old', listing('same.md'));
  await older;

  assert.equal(pocket.active, 'pmc', 'a stale navigation cannot open a file from the current folder');
  assert.deepEqual(pocket.rows().map((entry) => entry.name), ['..', 'same.md']);
});

for (const [outcome, lookup] of [
  ['resolves', () => listing('old.md')],
  ['fails', () => new Response(null, { status: 404 })],
]) {
  test(`Pocket keeps the current catalog when an older link lookup ${outcome}`, async (t) => {
    mockFontSetup(t);
    const { Pocket } = await import('../site/js/pocket.js');
    const respond = pendingListings(t);
    const pocket = new Pocket(() => {}, { stub: {} });
    pocket.stub = null;

    const older = pocket.openLink(`catalog-link-${outcome}/old.md`);
    const current = pocket.go(`catalog-link-current-${outcome}/`);
    respond(`catalog-link-current-${outcome}`, listing('current.txt'));
    await current;
    respond(`catalog-link-${outcome}`, lookup());
    await older;

    assert.equal(pocket.active, 'pmc');
    assert.equal(pocket.stub, null);
    assert.deepEqual(pocket.rows().map((entry) => entry.name), ['..', 'current.txt']);
  });
}

test('Pocket ignores an older file navigation when a cached folder replaces its listing', async (t) => {
  mockFontSetup(t);
  const { Pocket } = await import('../site/js/pocket.js');
  const respond = pendingListings(t);
  const pocket = new Pocket(() => {}, { stub: {} });
  pocket.stub = null;

  const cached = catalog.list('catalog-pocket-cached');
  respond('catalog-pocket-cached', listing('same.md'));
  await cached;

  const older = pocket.go('catalog-pocket-interleaved/same.md');
  const current = catalog.list('catalog-pocket-interleaved').then(() => pocket.go('catalog-pocket-cached/'));
  respond('catalog-pocket-interleaved', listing('same.md'));
  await Promise.all([older, current]);

  assert.equal(pocket.active, 'pmc', 'a superseded navigation cannot open a file once its listing has settled');
  assert.equal(pocket.note, null);
});

function desktopFrame(pane) {
  const labels = [];
  const paint = {
    bevel() {}, clip() {}, dither() {}, edge() {}, fill() {}, unclip() {},
    text(_font, _x, _y, text) { labels.push(text); },
  };
  pane.draw(paint, { x: 0, y: 0, w: 960, h: 400 }, { add() {} }, true);
  return labels;
}

const nextTurn = () => new Promise((resolve) => setImmediate(resolve));

test('Desktop requests the selected folder count before rendering the status line', async (t) => {
  mockFontSetup(t);
  const { PmcPane } = await import('../site/js/pmc.js');
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    calls.push(url);
    return url.endsWith('/child/')
      ? listing('inside.txt')
      : Response.json([{ name: 'child', type: 'directory', mtime: '2026-01-01' }]);
  });
  const pane = new PmcPane({ drawHeld: new Set(), requestDraw() {} }, 'catalog-status-ready');
  await pane.reload(0);

  pane.key({ code: 'ArrowDown' });
  await nextTurn();
  const requestsBeforeFrame = calls.slice();
  const first = desktopFrame(pane);
  const second = desktopFrame(pane);

  assert.deepEqual(calls, requestsBeforeFrame, 'building the status line cannot start a folder request');
  assert.ok(requestsBeforeFrame.includes('/content/catalog-status-ready/child/'));
  assert.ok(first.some((label) => label.includes('child/ · 1 item')));
  assert.deepEqual(second, first);
});

test('Desktop redraws do not retry a failed count request for the selected folder', async (t) => {
  mockFontSetup(t);
  const { PmcPane } = await import('../site/js/pmc.js');
  let countRequests = 0;
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (!url.endsWith('/child/')) {
      return Response.json([{ name: 'child', type: 'directory', mtime: '2026-01-01' }]);
    }
    countRequests++;
    return countRequests === 1 ? new Response(null, { status: 403 }) : listing('inside.txt');
  });
  const pane = new PmcPane({ drawHeld: new Set(), requestDraw() {} }, 'catalog-status-failed');
  await pane.reload(0);

  pane.key({ code: 'ArrowDown' });
  desktopFrame(pane);
  await nextTurn();
  t.signal.throwIfAborted();
  desktopFrame(pane);
  await nextTurn();

  assert.equal(countRequests, 1, 'the selected folder must not retry a failed count on redraw');
});
