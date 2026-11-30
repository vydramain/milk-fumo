import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const audit = new URL('./catalog.md', import.meta.url);
const inventory = JSON.parse(readFileSync(new URL('./inventory/declarations.json', import.meta.url), 'utf8'));
const consumers = {
  'catalog.js': ['workspace.js:208', 'pocket.js:109'],
  'pmc.js': ['workspace.js:197'],
  'config.js': ['catalog.js:35', 'catalog.js:40', 'pocket.js:70', 'pocket.js:71', 'workspace.js:99', 'pmc.js:40'],
  'download.js': ['image.js:23', 'media.js:69', 'note.js:25', 'app.js:71'],
};
const files = Object.keys(consumers);

function auditText() {
  assert.ok(existsSync(audit), 'Missing docs/audit/site-solid/catalog.md');
  return readFileSync(audit, 'utf8');
}

function sections(text, level) {
  const headings = [...text.matchAll(new RegExp(`^#{${level}} +(.+)$`, 'gm'))];
  return headings.map(({ 1: title, index }, i) => ({
    title,
    body: text.slice(index + headings[i][0].length, headings[i + 1]?.index),
  }));
}

function fileSections() {
  const modules = sections(auditText(), 2).flatMap(({ title, body }) => {
    const name = title.match(/^(?:`?(?:site\/js\/)?)([\w-]+\.js)`?(?:\s|$)/)?.[1];
    return name ? [{ name, body }] : [];
  });
  assert.deepEqual(modules.map(({ name }) => name).sort(), [...files].sort(), 'Catalog audit module sections');
  return modules;
}

function subsection(body, title, file) {
  const matches = sections(body, 3).filter((part) => part.title === title);
  assert.equal(matches.length, 1, `${file}: expected one ${title} section`);
  assert.ok(matches[0].body.trim(), `${file}: ${title} is empty`);
  return matches[0].body;
}

function tableRows(text) {
  return text.split('\n').filter((line) => line.startsWith('|')).map((line) =>
    line.trim().slice(1, -1).split(/(?<!\\)\|/).map((cell) => cell.trim()));
}

function sourceLines(path) {
  return readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8').trimEnd().split('\n');
}

test('includes the four source files in the catalog audit', () => {
  fileSections();
});

test('accounts for every inventoried catalog declaration with a source span and evidence', () => {
  for (const { name, body } of fileSections()) {
    const path = `site/js/${name}`;
    const declarations = inventory.filter((entry) => entry.path === path);
    assert.ok(declarations.length > 0, `${path} is missing from the source inventory`);
    const covered = new Set();
    const spans = tableRows(subsection(body, 'Объявления', name)).flatMap(([range, names, explanation]) => {
      const match = range.match(/^`(\d+)(?:[-–—](\d+))?`$/u);
      return match ? [{ first: Number(match[1]), last: Number(match[2] ?? match[1]), names, explanation }] : [];
    });
    const lines = sourceLines(path);
    for (const { first, last, names, explanation } of spans) {
      const label = `${path}:${first}–${last}`;
      assert.ok(first > 0 && last >= first && last <= lines.length, `${label}: invalid source span`);
      assert.ok(names && explanation, `${label}: missing declaration names or evidence`);
      const group = declarations.filter(({ line }) => line >= first && line <= last);
      assert.ok(group.length > 0, `${label}: no inventoried declarations in this span`);
      const listed = [...new Set([...names.matchAll(/`([^`]+)`/g)].map((match) => match[1]))].sort();
      const expected = [...new Set(group.map((entry) => entry.name))].sort();
      assert.deepEqual(listed, expected, `${label}: listed declaration names differ from the inventory`);
      for (const entry of group) {
        assert.ok(!covered.has(entry), `${path}:${entry.line}:${entry.column} ${entry.name} is covered twice`);
        covered.add(entry);
      }
    }
    const missing = declarations.filter((entry) => !covered.has(entry))
      .map(({ line, column, name: declaration }) => `${line}:${column} ${declaration}`);
    assert.deepEqual(missing, [], `${path}: missing declaration evidence`);
  }
});

test('assesses all five SOLID principles and reading order for each catalog module', () => {
  const principles = ['DIP', 'ISP', 'LSP', 'OCP', 'SRP'];
  for (const { name, body } of fileSections()) {
    const assessments = tableRows(subsection(body, 'SOLID', name)).flatMap(([label, ...evidence]) => {
      const principle = label.replaceAll('`', '');
      if (!principles.includes(principle)) return [];
      assert.ok(evidence.some(Boolean), `${name}: missing assessment for ${principle}`);
      return [principle];
    });
    assert.deepEqual(assessments.sort(), principles, `${name}: SOLID assessments`);
    subsection(body, 'Группировка', name);
  }
});

test('links actionable findings and cross-module claims to source and real consumers', () => {
  const identifiers = new Set();
  for (const { name, body } of fileSections()) {
    for (const consumer of consumers[name]) {
      const reference = `site/js/${consumer}`;
      assert.ok([...body.matchAll(/site\/js\/[\w-]+\.js:\d+/g)].some(([citation]) => citation === reference),
        `${name}: missing consumer evidence at ${reference}`);
    }
    const findings = subsection(body, 'Замечания', name);
    const items = sections(findings, 4);
    if (!items.length) {
      assert.match(findings, /Замечаний нет[.\s–—-]+\S/u, `${name}: explain why there is no finding`);
    }
    for (const { title, body: finding } of items) {
      const id = title.match(/^`?(CAT-\d{2,})`?(?:\s|[.:-]|$)/)?.[1];
      assert.ok(id && !identifiers.has(id), `${name}: finding requires a unique CAT identifier: ${title}`);
      identifiers.add(id);
      const citations = [...finding.matchAll(/(site\/js\/[\w-]+\.js):(\d+)/g)];
      assert.ok(citations.some(([, path]) => path === `site/js/${name}`), `${id}: missing source location in ${name}`);
      for (const [citation, path, line] of citations) {
        assert.ok(Number(line) > 0 && Number(line) <= sourceLines(path).length, `${id}: invalid citation ${citation}`);
      }
      for (const label of ['Сценарий', 'Контракт|Зависимость', 'Решение']) {
        const detail = new RegExp(`^(?:[-*] +)?(?:\\*\\*)?(?:${label})(?:\\*\\*)?[.:–—-]?(?:\\*\\*)? +\\S`, 'm');
        assert.match(finding, detail, `${id}: missing ${label}`);
      }
    }
  }
  assert.ok(identifiers.size > 0, 'Catalog audit should identify actionable findings');
});
