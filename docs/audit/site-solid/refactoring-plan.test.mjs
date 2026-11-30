import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { test } from 'node:test';

const plan = new URL('refactoring-plan.md', import.meta.url);
const inventory = new URL('inventory/files.json', import.meta.url);
const auditFiles = ['entrypoints.md', 'interface-modes.md', 'catalog.md', 'viewers.md', 'notes.md', 'rendering.md'];
const stands = new Map([
  ['Desktop', new URL('../../design-system/index.html', import.meta.url)],
  ['Pocket', new URL('../../pocket-design-system/index.html', import.meta.url)],
]);

function readSection(title) {
  assert.ok(existsSync(plan), `Missing refactoring-plan.md with section «${title}»`);
  const sections = readFileSync(plan, 'utf8').split(/^## /m).slice(1);
  const section = sections.find((chunk) => chunk.split('\n')[0].trim() === title);
  assert.ok(section, `Missing plan section «${title}»`);
  return section;
}

function tableRows(section, columns) {
  const lines = section.split('\n').filter((line) => /^\s*\|.*\|\s*$/.test(line));
  const cells = lines.map((line) => line.trim().slice(1, -1).split(/(?<!\\)\|/).map((cell) => cell.trim()));
  const [header, delimiter, ...rows] = cells;
  assert.deepEqual(header, columns, `Wrong columns in plan table «${section.split('\n')[0]}»`);
  assert.ok(delimiter?.length === columns.length && delimiter.every((cell) => /^:?-{3,}:?$/.test(cell)),
    `Missing Markdown table separator for ${columns[0]}`);
  assert.ok(rows.length > 0, `Missing plan rows for ${columns[0]}`);

  for (const row of rows) {
    assert.equal(row.length, columns.length, `Incomplete plan row for ${row[0]}`);
  }

  return rows;
}

function codeSpans(value) {
  return [...value.matchAll(/`([^`]+)`/g)].map(([, code]) => code);
}

function links(value) {
  return [...value.matchAll(/\[([^\]]+)\]\(([^()\s]+)\)/g)].map(([, label, target]) => ({
    label,
    url: new URL(target, plan),
  }));
}

function assertDescription(value, context) {
  assert.match(value, /\p{L}.*\s+\p{L}/u, `Missing description: ${context}`);
}

function headingSlug(heading) {
  return heading.toLowerCase().replace(/[^\p{L}\p{N}_ -]/gu, '').replace(/ /g, '-');
}

function assertFindings(value, context, source) {
  const references = links(value);
  assert.ok(references.length > 0, `Missing audit findings for ${context}`);

  for (const { label, url } of references) {
    const file = new URL(url);
    file.hash = '';
    assert.ok(auditFiles.some((name) => file.href === new URL(name, plan).href),
      `Finding for ${context} does not link to an audit report: ${url.href}`);

    const report = readFileSync(file, 'utf8');
    const headings = [...report.matchAll(/^#{2,4}\s+(.+)$/gm)].map(([, heading]) => heading);
    const reference = decodeURIComponent(url.hash.slice(1));
    const heading = headings.find((title) => headingSlug(title) === reference);
    if (reference) {
      assert.ok(heading, `Broken audit anchor for ${context}: ${url.href}`);
    }

    const findings = [...report.matchAll(/^(?:#{3,4}\s+|\|\s*)(S[2367]-\d+|CAT-\d+|VIEW-\d+)\b/gm)]
      .map(([, id]) => id);
    const id = label.match(/\b(?:S[2367]-\d+|CAT-\d+|VIEW-\d+)\b/)?.[0]
      ?? heading?.match(/^(?:S[2367]-\d+|CAT-\d+|VIEW-\d+)\b/)?.[0];
    const exactSourceSection = source && [source, posix.basename(source)].includes(heading?.replaceAll('`', ''));
    assert.ok(id ? findings.includes(id) : exactSourceSection,
      `Reference for ${context} must identify a real audit finding or the exact audited source section: ${label}`);
  }
}

function sourceRows() {
  return tableRows(readSection('Решения по исходным файлам'), [
    'Файл', 'Решение', 'Целевые модули', 'Выводы аудита', 'Сценарий сопровождения',
  ]);
}

test('AC5 records dispositions and audit findings for every inventoried source file', () => {
  const rows = sourceRows();
  const paths = JSON.parse(readFileSync(inventory, 'utf8'));
  assert.deepEqual(rows.map(([file]) => file.replaceAll('`', '')).sort(), [...paths].sort(),
    'Each inventoried source file needs exactly one disposition');

  for (const [file, decision, , findings, maintenance] of rows) {
    assertDescription(decision, `retained, simplified or moved code in ${file}`);
    assertDescription(maintenance, `maintenance scenario for ${file}`);
    assertFindings(findings, file, file.replaceAll('`', ''));
  }
});

test('AC5 connects source decisions to target modules with public contracts and dependency directions', () => {
  const rows = tableRows(readSection('Целевые модули'), [
    'Модуль', 'Назначение', 'Публичный контракт', 'Исходящие зависимости',
  ]);
  const modules = new Set();

  for (const [module, purpose, contract, dependencies] of rows) {
    const [path] = codeSpans(module);
    assert.match(path ?? '', /^site\/\S+\.\w+$/, `Missing target file name for ${module}`);
    assert.ok(!modules.has(path), `Duplicate target module ${path}`);
    modules.add(path);
    assertDescription(purpose, `purpose of ${path}`);
    assertDescription(contract, `public contract of ${path}`);
    assert.ok(/\p{L}/u.test(dependencies), `Missing outgoing dependencies or explicit absence for ${path}`);
  }

  const targets = new Set();

  for (const [file, , target] of sourceRows()) {
    const paths = codeSpans(target);
    assert.ok(paths.length > 0 || /^(?:нет|[-–—])$/iu.test(target), `Missing target module decision for ${file}`);
    for (const path of paths) {
      assert.ok(modules.has(path), `Undocumented target module ${path} for ${file}`);
      targets.add(path);
    }
  }

  assert.deepEqual(targets, modules, 'Each target module must be linked to a source decision');
});

test('AC6 gives each refactoring task a priority, valid prerequisites, concrete files, result, checks and audit links', () => {
  const rows = tableRows(readSection('Порядок рефакторинга'), [
    'Подзадача', 'Приоритет', 'Зависимости', 'Файлы', 'Результат', 'Локальные проверки', 'Выводы аудита',
  ]);
  assert.ok(rows.length > 1, 'Missing sequence of refactoring tasks');
  const graph = new Map();

  for (const [task, priority, dependencies, files, result, checks, findings] of rows) {
    const id = task.match(/\bR\d+\b/)?.[0];
    assert.ok(id, `Missing task identifier in ${task}`);
    assert.ok(!graph.has(id), `Duplicate refactoring task ${id}`);
    assert.match(priority, /^`?P\d+`?$/, `Missing priority for ${id}`);

    const prerequisites = dependencies.match(/\bR\d+\b/g) ?? [];
    assert.ok(prerequisites.length > 0 || /^(?:нет|[-–—])$/iu.test(dependencies), `Missing dependencies for ${id}`);
    graph.set(id, prerequisites);

    const paths = codeSpans(files);
    assert.ok(paths.length > 0, `Missing affected files for ${id}`);
    assert.ok(paths.every((path) => /^(?:[\w.-]+\/)+[\w.-]+\.\w+$/.test(path)),
      `Affected files for ${id} must be concrete repository paths`);
    assertDescription(result, `expected result of ${id}`);
    assertDescription(checks, `local checks for ${id}`);
    assertFindings(findings, id);
  }

  const visiting = new Set();
  const visited = new Set();

  function visit(id) {
    assert.ok(graph.has(id), `Unknown prerequisite ${id}`);
    assert.ok(!visiting.has(id), `Cyclic refactoring prerequisites at ${id}`);
    if (visited.has(id)) return;

    visiting.add(id);
    graph.get(id).forEach(visit);
    visiting.delete(id);
    visited.add(id);
  }

  for (const id of graph.keys()) visit(id);
});

test('AC7 covers all required regression scenarios with actions, observable results and applicable design stands', () => {
  const section = readSection('Матрица регрессий');
  assert.match(section, /^### Запланированные проверки\s*$/m, 'Mark the regression scenarios as planned');
  const rows = tableRows(section, ['Сценарий', 'Условия', 'Действия', 'Ожидаемый результат', 'Где проверять']);
  const coverage = new Set();
  const standCoverage = new Set();

  for (const [scenario, conditions, actions, result, where] of rows) {
    assert.ok(scenario, 'Missing regression scenario');
    assertDescription(conditions, `conditions for ${scenario}`);
    assertDescription(actions, `actions for ${scenario}`);
    assertDescription(result, `observable result for ${scenario}`);
    assert.ok(/\p{L}/u.test(where), `Missing check environment for ${scenario}`);

    const topics = codeSpans(`${scenario} ${conditions}`);
    topics.forEach((topic) => coverage.add(topic));

    for (const { url } of links(where)) {
      const file = new URL(url);
      file.search = '';
      file.hash = '';
      for (const [mode, stand] of stands) {
        if (file.href !== stand.href) continue;

        assert.ok(existsSync(stand), `Missing ${mode} design stand`);
        if (url.hash) {
          const ids = [...readFileSync(stand, 'utf8').matchAll(/\bid=["']([^"']+)["']/g)].map(([, id]) => id);
          assert.ok(ids.includes(decodeURIComponent(url.hash.slice(1))), `Broken design stand anchor: ${url.href}`);
        }
        assert.ok(topics.includes(mode), `Linked ${mode} stand without corresponding scenario conditions: ${scenario}`);
        standCoverage.add(mode);
      }
    }
  }

  for (const topic of [
    'Desktop', 'Pocket', 'Default', 'Win-55', 'keyboard', 'mouse', 'touch', 'focus', 'dom-controls',
    'deep-link', 'history', 'catalog', 'notes', 'media', 'embedded-app', 'error-page',
  ]) {
    assert.ok(coverage.has(topic), `Missing regression coverage for ${topic}`);
  }

  assert.deepEqual(standCoverage, new Set(stands.keys()), 'Link both design stands from applicable scenarios');
});
