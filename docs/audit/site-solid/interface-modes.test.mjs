import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const report = new URL('./interface-modes.md', import.meta.url);
const inventory = new URL('./inventory/declarations.json', import.meta.url);
const paths = ['site/js/workspace.js', 'site/js/pocket.js', 'site/js/layout.js'];

function readAudit() {
  assert.ok(existsSync(report), 'Missing interface-modes.md audit for Workspace, Pocket, and layout');
  const headings = readFileSync(report, 'utf8').split(/^## /m).slice(1);
  return new Map(headings.map((heading) => {
    const [title, ...body] = heading.split('\n');
    return [title.trim().replace(/^`(.*)`$/, '$1'), body.join('\n')];
  }));
}

function section(audit, title) {
  const body = audit.get(title);
  assert.ok(body?.trim(), `Missing audit section for ${title}`);
  return body;
}

function assertLabeledProse(body, label) {
  const row = body.split('\n').find((line) => line.startsWith(`- **${label}**`));
  const prose = row?.slice(label.length + 6).replace(/^\s*[:–—-]?\s*/, '');
  assert.match(prose ?? '', /\p{L}/u, `Missing explanation for ${label}`);
}

function citations(body) {
  return Array.from(body.matchAll(/(site\/js\/[\w-]+\.js):(\d+)(?:[-–—](\d+))?/g),
    ([, path, start, end]) => ({ path, start: Number(start), end: Number(end ?? start) }));
}

test('audits all three interface modules against the five SOLID principles and explains their reading order', () => {
  const audit = readAudit();

  for (const path of paths) {
    const body = section(audit, path);
    for (const label of ['SRP', 'OCP', 'LSP', 'ISP', 'DIP', 'Порядок чтения']) {
      assertLabeledProse(body, label);
    }
  }
});

test('covers each inventoried declaration by source range and name in a documented group', () => {
  const audit = readAudit();
  const declarations = JSON.parse(readFileSync(inventory, 'utf8'));

  for (const path of paths) {
    const body = section(audit, path);
    const rows = declarations.filter((row) => row.path === path);
    assert.ok(rows.length > 0, `Inventory has no declarations for ${path}`);
    const groups = Array.from(
      body.matchAll(/^\|\s*`?(\d+)(?:[-–—](\d+))?`?\s*\|([^|]+)\|(.+)\|\s*$/gm),
      ([, first, last, names, analysis]) => ({
        first: Number(first),
        last: Number(last ?? first),
        names: [...names.matchAll(/`([^`]+)`/g)].map(([, name]) => name),
        analysis,
      }),
    );
    const covered = new Set();

    for (const { first, last, names, analysis } of groups) {
      assert.ok(names.length > 0, `No named declarations in ${path}:${first}-${last}`);
      assert.match(analysis, /\p{L}/u, `No written analysis for ${path}:${first}-${last}`);

      for (const name of names) {
        const matches = rows.filter((row) => row.name === name && row.line >= first && row.line <= last);
        assert.ok(matches.length > 0, `No inventoried declaration ${name} in ${path}:${first}-${last}`);
        matches.forEach((row) => covered.add(row));
      }
    }

    const missing = rows.filter((row) => !covered.has(row));
    assert.equal(missing.length, 0, `Uncovered declarations in ${path}\n${missing.slice(0, 10)
      .map(({ line, column, kind, name, scope }) => `${line}:${column} ${kind} ${name} (${scope})`)
      .join('\n')}`);
  }
});

test('traces the entry point, layout, and viewer contracts to their real call sites', () => {
  const links = citations(section(readAudit(), 'Межмодульные контракты'));
  const expected = {
    'main.js': [74, 78, 95, 283, 382, 383],
    'workspace.js': [162, 431, 432, 804],
    'pocket.js': [272, 284, 289, 295, 398, 403],
    'layout.js': [102, 134],
    'media.js': [269],
    'image.js': [108],
    'note.js': [125],
    'app.js': [148, 197],
  };

  for (const [file, lines] of Object.entries(expected)) {
    const path = `site/js/${file}`;
    for (const line of lines) {
      assert.ok(links.some(({ path: cited, start, end }) => cited === path && start <= line && line <= end),
        `Missing source evidence at ${path}:${line}`);
    }
  }
});

test('gives each finding an identifier, source location, change scenario, contract, and proposed resolution', () => {
  const body = section(readAudit(), 'Замечания');
  const findings = body.split(/^### /m).slice(1);
  assert.ok(findings.length > 0, 'Missing findings with stable S3 identifiers');
  const ids = new Set();

  for (const finding of findings) {
    const id = finding.match(/^(S3-\d+)\b/)?.[1];
    assert.ok(id, 'Missing stable S3 identifier in finding heading');
    assert.ok(!ids.has(id), `Duplicate finding identifier ${id}`);
    ids.add(id);
    for (const label of ['Место', 'Сценарий', 'Контракт', 'Решение']) {
      assertLabeledProse(finding, label);
    }
    const location = finding.split('\n').find((line) => line.startsWith('- **Место**'));
    assert.ok(citations(location).some(({ path }) => paths.includes(path)), `Missing source location for ${id}`);
  }
});
