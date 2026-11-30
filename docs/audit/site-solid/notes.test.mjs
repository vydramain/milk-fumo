import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const notes = new URL('notes.md', import.meta.url);
const inventory = JSON.parse(readFileSync(new URL('inventory/declarations.json', import.meta.url), 'utf8'));
const paths = ['note', 'markdown', 'texts'].map((name) => `site/js/${name}.js`);
const principles = ['SRP', 'OCP', 'LSP', 'ISP', 'DIP'];

function readNotes() {
  return existsSync(notes) ? readFileSync(notes, 'utf8') : '';
}

function sections(document, level) {
  const heading = new RegExp(`^#{${level}} (.+)$`, 'gm');
  const matches = [...document.matchAll(heading)];
  return new Map(matches.map(([title, name], index) => {
    const start = matches[index].index + title.length;
    return [name.replaceAll('`', '').trim(), document.slice(start, matches[index + 1]?.index).trim()];
  }));
}

function tableRows(document) {
  return document.split('\n').filter((line) => line.startsWith('|') && line.endsWith('|'))
    .map((line) => line.slice(1, -1).split(/(?<!\\)\|/).map((cell) => cell.trim()));
}

function spans(section) {
  return tableRows(section).flatMap(([location, elements, assessment]) => {
    const match = location.match(/^(\d+)(?:[–-](\d+))?$/);
    if (!match || !assessment || !elements) return [];
    const first = Number(match[1]);
    const last = Number(match[2] ?? match[1]);
    const names = new Set([...elements.matchAll(/`([^`]+)`/g)].map(([, name]) => name));
    return [{ first, last, names }];
  });
}

function citations(document) {
  return [...document.matchAll(/(site\/js\/[\w.]+\.js)(?::|#L)(\d+)(?:[–-]L?(\d+))?/g)]
    .map(([, path, first, last = first]) => ({ path, first: Number(first), last: Number(last) }));
}

test('notes audit has one file section for each module in S6', () => {
  const document = readNotes();
  const fileHeadings = [...document.matchAll(/^## `?(site\/js\/[\w.]+\.js)`?\s*$/gm)]
    .map(([, path]) => path);
  assert.deepEqual(fileHeadings.sort(), [...paths].sort(), 'notes.md must cover note.js, markdown.js and texts.js exactly once');
});

for (const path of paths) {
  test(`${path} audit accounts for every inventoried declaration`, () => {
    const section = sections(readNotes(), 2).get(path) ?? '';
    const evidence = spans(section);
    const declarations = inventory.filter((entry) => entry.path === path);
    assert.ok(declarations.length > 0, `Expected declarations in the S1 inventory for ${path}`);
    assert.ok(evidence.length > 0, `notes.md needs declaration assessments for ${path}`);
    const counts = new Map();
    for (const { name, line } of declarations) {
      const key = `${line}:${name}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const uncovered = declarations.filter(({ name, line, column }) => {
      const needsColumn = name === '(anonymous)' || counts.get(`${line}:${name}`) > 1;
      const element = needsColumn ? `${name}@${line}:${column}` : name;
      return !evidence.some(({ first, last, names }) => first <= line && line <= last && names.has(element));
    });
    assert.deepEqual(
      uncovered.map(({ line, column, kind, name }) => `${path}:${line}:${column} ${kind} ${name}`),
      [],
      'Every declaration must have an assessment identifying it by name and source range',
    );
  });

  test(`${path} audit assesses all five SOLID principles and explains the reading order`, () => {
    const section = sections(readNotes(), 2).get(path) ?? '';
    const assessed = tableRows(section).filter(([principle, assessment]) => principles.includes(principle) && assessment)
      .map(([principle]) => principle);
    assert.deepEqual(assessed.sort(), [...principles].sort(), `notes.md needs a SOLID assessment for ${path}`);
    assert.match(sections(section, 3).get('Порядок чтения') ?? '', /\p{L}/u, `notes.md needs a reading order for ${path}`);
  });
}

test('notes audit documents the actual Desktop, Pocket and quick-view consumers', () => {
  const consumers = citations(sections(readNotes(), 2).get('Использование') ?? '');
  const expected = [
    ['workspace', 99, 99, 'Desktop tutorial entry'],
    ['workspace', 435, 436, 'Desktop note tile'],
    ['workspace', 154, 157, 'Desktop tutorial progress'],
    ['pocket', 193, 195, 'Pocket tutorial progress'],
    ['pocket', 397, 398, 'Pocket note drawing'],
    ['pmc', 233, 235, 'pmc quick-view factory'],
    ['pmc', 303, 305, 'pmc quick-view drawing'],
  ];
  for (const [module, first, last, contract] of expected) {
    const found = consumers.some((link) =>
      link.path === `site/js/${module}.js` && link.first <= last && link.last >= first);
    const location = first === last ? first : `${first}–${last}`;
    assert.ok(found, `notes.md needs a source citation for ${contract} in ${module}.js:${location}`);
  }
});

test('notes audit findings identify source, change scenario, contract and decision', () => {
  const findings = [...sections(sections(readNotes(), 2).get('Замечания') ?? '', 3)];
  assert.ok(findings.length > 0, 'notes.md needs at least one actionable finding');
  const ids = findings.map(([title]) => {
    const id = title.match(/^(S6-\d{2})\b/)?.[1];
    assert.ok(id, `Expected an S6 finding ID for "${title}"`);
    return id;
  });
  assert.equal(new Set(ids).size, findings.length, 'S6 finding IDs must be unique');

  for (const [title, finding] of findings) {
    const fields = new Map([...finding.matchAll(/\*\*(Место|Сценарий|Контракт|Решение)\*\*[:.]?\s+([^\n]+)/g)]
      .map(([, label, description]) => [label, description.trim()]));
    for (const label of ['Место', 'Сценарий', 'Контракт', 'Решение']) {
      assert.match(fields.get(label) ?? '', /\p{L}/u, `"${title}" needs a value for "${label}"`);
    }
    assert.ok(citations(fields.get('Место')).some(({ path }) => paths.includes(path)),
      `"${title}" needs an in-scope source citation`);
  }
});
