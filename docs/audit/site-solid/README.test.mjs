import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { test } from 'node:test';

const index = new URL('README.md', import.meta.url);
const plan = new URL('refactoring-plan.md', import.meta.url);
const inventory = new URL('inventory/', import.meta.url);
const reports = ['entrypoints.md', 'interface-modes.md', 'catalog.md', 'viewers.md', 'notes.md', 'rendering.md']
  .map((file) => new URL(file, index).href);
const revision = 'd9d9c6a93f38924aeedc9bc2ba157658e6f40338';

function readIndex(purpose) {
  assert.ok(existsSync(index), `Missing README.md with ${purpose}`);
  return readFileSync(index, 'utf8');
}

function inventoryRows(file) {
  return JSON.parse(readFileSync(new URL(file, inventory), 'utf8'));
}

function links(markdown) {
  return [...markdown.matchAll(/\[[^\]\n]+\]\(<([^>\n]+)>\)|\[[^\]\n]+\]\(([^()\s]+)\)/g)]
    .map(([, enclosed, plain]) => new URL(enclosed ?? plain, index));
}

function targetFile(url) {
  const file = new URL(url);
  file.hash = '';
  file.search = '';
  return file.href;
}

function anchor(url) {
  return decodeURIComponent(url.hash.slice(1));
}

function headingSlug(heading) {
  return heading.trim().toLowerCase().replace(/[^\p{L}\p{N}_ -]/gu, '').replace(/ /g, '-');
}

function headings(markdown) {
  return [...markdown.matchAll(/^#{1,6}\s+(.+)$/gm)].map(([, title]) => title.replace(/\s+#+\s*$/, ''));
}

function normalizedNumbers(markdown) {
  return markdown.replace(/(?<=\d)[ ,\u00a0\u202f](?=\d{3}\b)/gu, '');
}

function findSection(markdown, title, message) {
  const sections = markdown.split(/^#{2,3}\s+/m).slice(1);
  const section = sections.find((chunk) => title.test(chunk.split('\n')[0]));
  assert.ok(section, message);
  return section;
}

test('indexes each source by its own audit section and its applicable refactoring step or retained decision', () => {
  const readme = readIndex('source-to-audit and plan navigation');
  const paths = inventoryRows('files.json');
  const planText = readFileSync(plan, 'utf8');
  const steps = [...planText.matchAll(/^\|\s*(R\d+)\.[^|]*\|[^|]*\|[^|]*\|([^|]*)\|/gm)];
  const planAnchors = new Set(['порядок-рефакторинга', 'решения-по-исходным-файлам', 'условия-для-отложенных-изменений']);
  const rows = readme.split('\n').filter((line) => /^\s*\|/.test(line));

  for (const path of paths) {
    const matches = rows.filter((row) => row.split('|')[1]?.trim().includes(path));
    assert.equal(matches.length, 1, `Expected one navigation row for ${path}`);
    const row = matches[0];
    const destinations = links(row);
    const audit = destinations.find((url) => reports.includes(targetFile(url)) && url.hash);
    assert.ok(audit, `Missing link to the audited section for ${path}`);
    const sourceHeading = headings(readFileSync(targetURL(audit), 'utf8')).find((heading) =>
      headingSlug(heading) === anchor(audit));
    assert.ok([path, posix.basename(path)].includes(sourceHeading?.replaceAll('`', '')),
      `Audit link for ${path} points to the wrong section: ${audit.href}`);

    const planLink = destinations.find((url) => targetFile(url) === plan.href && planAnchors.has(anchor(url)));
    assert.ok(planLink, `Missing link to the plan decision or steps for ${path}`);
    const applicable = steps.filter(([, , affected]) => affected.includes('\x60' + path + '\x60'))
      .map(([, id]) => id);
    const cited = row.match(/\bR\d+\b/g) ?? [];
    assert.ok(cited.every((id) => steps.some(([, step]) => step === id)), `Unknown refactoring step for ${path}`);
    if (applicable.length > 0) {
      assert.ok(cited.some((id) => applicable.includes(id)), `Missing an applicable refactoring step for ${path}`);
    }
  }
});

function targetURL(url) {
  return new URL(targetFile(url));
}

test('explains how to locate scoped declarations and follow them to the audit and plan', () => {
  const readme = readIndex('declaration lookup instructions');
  const destinations = new Set(links(readme).map(targetFile));
  for (const file of ['README.md', 'files.json', 'declarations.json', 'member-accesses.json']) {
    assert.ok(destinations.has(new URL(file, inventory).href), `Missing inventory link for ${file}`);
  }
  for (const field of ['path', 'name', 'scope', 'line', 'column']) {
    assert.match(readme, new RegExp(`\\b${field}\\b`), `Explain the ${field} coordinate used to identify declarations`);
  }

  const paths = inventoryRows('files.json');
  const coordinates = [...readme.matchAll(/(site\/[\w./-]+\.js):(\d+):(\d+)/g)];
  const declarations = inventoryRows('declarations.json');
  assert.ok(coordinates.some(([, path, line, column]) => paths.includes(path) && declarations.some((entry) =>
    entry.path === path && entry.line === Number(line) && entry.column === Number(column))),
  'Include a worked declaration lookup using real file, line and column coordinates');
});

test('publishes the base revision, reproducible coverage check and reconciliation totals', () => {
  const readme = normalizedNumbers(readIndex('reproducible reconciliation results'));
  const paths = inventoryRows('files.json');
  const declarations = inventoryRows('declarations.json');
  const accesses = inventoryRows('member-accesses.json');

  assert.ok(readme.includes(revision), 'Missing the full base revision');
  assert.match(readme, /node\s+docs\/audit\/site-solid\/inventory\/inventory\.mjs\s+check\b/,
    'Publish the command used for the inventory reconciliation');
  for (const [name, count] of [
    ['files', paths.length],
    ['JavaScript modules', paths.filter((path) => path.endsWith('.js')).length],
    ['declarations', declarations.length],
    ['member accesses', accesses.length],
  ]) {
    assert.match(readme, new RegExp(`\\b${count}\\b`), `Missing reconciled count for ${name}`);
  }
  assert.match(readme, /(?:\b0\b[^.\n|]{0,30}пропуск|пропуск[^.\n|]{0,35}(?:\b0\b|\bнет\b|не (?:выявлено|найдено|обнаружено)))/iu,
    'Record the zero-omission result explicitly');
});

test('records linked evidence for every acceptance criterion and Definition of Done item', () => {
  const readme = readIndex('AC1–AC7 and DoD1–DoD4 evidence');
  const rows = readme.split('\n').filter((line) => /^\s*\|/.test(line));
  const inv = (file) => new URL(file, inventory).href;
  const evidence = {
    AC1: [inv('files.json'), ...reports],
    AC2: [inv('declarations.json'), inv('README.md')],
    AC3: reports,
    AC4: [...reports, inv('declarations.json')],
    AC5: [plan.href],
    AC6: [plan.href],
    AC7: [plan.href],
    DoD1: [inv('README.md'), inv('files.json'), inv('declarations.json')],
    DoD2: reports,
    DoD3: [plan.href],
    DoD4: [plan.href],
  };

  for (const [id, allowed] of Object.entries(evidence)) {
    const entries = rows.filter((line) => new RegExp(`^${id}\\b`).test(line.split('|')[1].trim().replace(/^[`*_]+/, '')));
    assert.equal(entries.length, 1, `Missing or duplicate evidence row for ${id}`);
    const destinations = links(entries[0]);
    assert.ok(destinations.some((url) => allowed.includes(targetFile(url))),
      `Evidence for ${id} must lead to the relevant inventory, audit report or plan`);
  }
});

test('distinguishes executed audit checks with outcomes from future regression checks', () => {
  const readme = readIndex('separate executed and planned checks');
  const executed = findSection(readme, /выполнен.*проверк|проверк.*выполнен/iu, 'Missing executed checks section');
  const planned = findSection(readme, /запланирован.*проверк|проверк.*запланирован/iu, 'Missing planned checks section');

  assert.match(executed, /inventory\.mjs\s+check\b/, 'Show the executed inventory check');
  assert.match(executed, /node\s+--test\b/, 'Show the executed audit tests');
  assert.match(executed, /пройден|прошл|успеш|пропуск|\bpass\b/iu, 'Record observed results of executed checks');
  assert.ok(links(planned).some((url) => targetFile(url) === plan.href && anchor(url) === 'матрица-регрессий'),
    'Link the refactoring regression matrix as planned work');
});

test('resolves local README links and their Markdown or HTML anchors', () => {
  const readme = readIndex('resolvable local links');
  const destinations = links(readme).filter((url) => url.protocol === 'file:');
  assert.ok(destinations.length > 0, 'README needs local links to its evidence');

  for (const url of destinations) {
    const file = targetURL(url);
    assert.ok(existsSync(file), `Broken local link in README: ${url.href}`);
    if (!url.hash || !/\.(?:md|html?)$/i.test(file.pathname)) continue;

    const text = readFileSync(file, 'utf8');
    const slugs = new Set();
    for (const title of headings(text)) {
      const slug = headingSlug(title);
      let unique = slug;
      for (let suffix = 1; slugs.has(unique); suffix++) {
        unique = `${slug}-${suffix}`;
      }
      slugs.add(unique);
    }
    for (const [, id] of text.matchAll(/\b(?:id|name)=["']([^"']+)["']/g)) slugs.add(id);

    assert.ok(slugs.has(anchor(url)), `Broken local anchor in README: ${url.href}`);
  }
});
