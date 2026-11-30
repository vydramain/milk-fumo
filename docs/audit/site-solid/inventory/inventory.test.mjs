import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const revision = 'd9d9c6a93f38924aeedc9bc2ba157658e6f40338';
const inventory = fileURLToPath(new URL('.', import.meta.url));
const repository = fileURLToPath(new URL('../../../../', import.meta.url));
const cli = join(inventory, 'inventory.mjs');

function git(...args) {
  return execFileSync('git', args, { cwd: repository, encoding: 'utf8' });
}

function run(command, output) {
  assert.ok(existsSync(cli), 'The inventory CLI must be available to generate and check the base revision');
  const result = spawnSync(process.execPath, [cli, command, '--revision', revision, '--output', output], {
    cwd: repository,
    encoding: 'utf8',
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  return result;
}

function generate(t) {
  const output = mkdtempSync(join(inventory, '.inventory-test-'));
  t.after(() => rmSync(output, { recursive: true, force: true }));
  const result = run('generate', output);
  assert.equal(result.status, 0, result.stderr);
  return output;
}

function read(output, name) {
  return JSON.parse(readFileSync(join(output, name), 'utf8'));
}

test('regenerates the published inventory for the complete base-revision site tree', (t) => {
  const output = generate(t);
  const paths = git('ls-tree', '-rz', '--name-only', revision, '--', 'site').split('\0').filter(Boolean);
  assert.deepEqual(read(output, 'files.json'), paths);

  const modules = [...new Set(read(output, 'declarations.json').map(({ path }) => path))].sort();
  assert.deepEqual(modules, paths.filter((path) => path.endsWith('.js')));

  for (const name of ['files.json', 'declarations.json']) {
    assert.deepEqual(read(output, name), read(inventory, name), `${name} differs from the published inventory`);
  }

  const result = run('check', output);
  assert.equal(result.status, 0, result.stderr);
});

test('records scoped declarations, including distinct same-line callbacks and instance fields', (t) => {
  const rows = read(generate(t), 'declarations.json');
  const expected = [
    { file: 'app', line: 15, kind: 'constant', name: 'BAR' },
    { file: 'app', line: 15, kind: 'constant', name: 'STATUS' },
    { file: 'app', line: 19, kind: 'function', name: 'parseMessage' },
    { file: 'app', line: 19, kind: 'parameter', name: 'data', scope: /parseMessage/ },
    { file: 'app', line: 26, kind: 'class', name: 'AppSession' },
    { file: 'app', line: 35, kind: 'field', name: '#status', scope: /AppSession/ },
    { file: 'app', line: 65, kind: 'method', name: 'snapshot', scope: /AppSession/ },
    { file: 'app', line: 66, kind: 'constant', name: 'state', scope: /snapshot/ },
    { file: 'app', line: 66, kind: 'constant', name: 'share', scope: /snapshot/ },
    { file: 'app', line: 147, kind: 'field', name: /^(?:this\.)?ws$/, scope: /AppPane/ },
    { file: 'markdown', line: 11, kind: 'variable', name: 'list', scope: /parse/ },
    { file: 'pocket', line: 507, kind: 'field', name: /^(?:this\.)?shapes$/, scope: /tabStrip/ },
    { file: 'pocket', line: 515, kind: 'constant', name: 'i', scope: /tabStrip/ },
    { file: 'pocket', line: 515, kind: 'constant', name: 'id', scope: /tabStrip/ },
    { file: 'pocket', line: 560, kind: 'parameter', name: 'id', scope: /keysOf/ },
    { file: 'pocket', line: 560, kind: 'parameter', name: 'pressed', scope: /keysOf/ },
    { file: 'pocket', line: 560, kind: 'parameter', name: 'clickOnRelease', scope: /keysOf/ },
  ];

  for (const { file, line, kind, name, scope } of expected) {
    const row = rows.find((row) => row.path === `site/js/${file}.js` && row.line === line &&
      row.kind === kind && (typeof name === 'string' ? row.name === name : name.test(row.name)));
    assert.ok(row, `Missing ${kind} ${name} at site/js/${file}.js:${line}`);
    assert.equal(typeof row.scope, 'string');
    assert.ok(row.scope.length > 0);
    if (scope) assert.match(row.scope, scope);
  }

  const callbacks = rows.filter(({ path, kind, line }) =>
    path === 'site/js/app.js' && kind === 'callback' && line === 148);
  assert.equal(callbacks.length, 2);
  assert.equal(new Set(callbacks.map(({ column }) => column)).size, 2);
  for (const { scope } of callbacks) assert.match(scope, /AppPane.*constructor/);

  const nested = rows.find(({ path, kind, line }) =>
    path === 'site/js/pocket.js' && kind === 'callback' && line === 561);
  assert.ok(nested, 'Missing the callback nested inside the arrow declared in Pocket.keysOf');
  assert.match(nested.scope, /keysOf.*\bc\b/);

  const sources = new Map();
  for (const { path, line, column } of rows) {
    if (!sources.has(path)) sources.set(path, git('show', `${revision}:${path}`).split('\n'));
    const source = sources.get(path)[line - 1];
    assert.ok(Number.isInteger(line) && typeof source === 'string', `Invalid line ${path}:${line}`);
    assert.ok(Number.isInteger(column) && column > 0 && column <= source.length, `Invalid column ${path}:${line}:${column}`);
  }
});

test('rejects an inventory copy with one file row deleted', (t) => {
  const output = generate(t);
  const paths = read(output, 'files.json');
  const missing = 'site/error.html';
  assert.ok(paths.includes(missing));
  writeFileSync(join(output, 'files.json'), JSON.stringify(paths.filter((path) => path !== missing)));

  const result = run('check', output);
  assert.notEqual(result.status, 0, 'The checker accepted an inventory missing site/error.html');
  assert.match(result.stdout + result.stderr, /site\/error\.html/);
});

test('rejects an inventory copy with one declaration row deleted', (t) => {
  const output = generate(t);
  const rows = read(output, 'declarations.json');
  const index = rows.findIndex(({ path, kind, line, name }) =>
    path === 'site/js/pocket.js' && kind === 'parameter' && line === 560 && name === 'clickOnRelease');
  assert.ok(index >= 0, 'The original inventory must include the parameter under test');
  rows.splice(index, 1);
  writeFileSync(join(output, 'declarations.json'), JSON.stringify(rows));

  const result = run('check', output);
  assert.notEqual(result.status, 0, 'The checker accepted an inventory missing a destructured parameter');
  assert.match(result.stdout + result.stderr, /site\/js\/pocket\.js/);
  assert.match(result.stdout + result.stderr, /clickOnRelease/);
});
