import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const revision = 'd9d9c6a93f38924aeedc9bc2ba157658e6f40338';
const repository = fileURLToPath(new URL('../../../', import.meta.url));
const report = new URL('viewers.md', import.meta.url);
const inventory = JSON.parse(readFileSync(new URL('inventory/declarations.json', import.meta.url), 'utf8'));
const modules = ['app', 'image', 'media', 'tags'].map((name) => `site/js/${name}.js`);

function readReport(contract) {
  assert.ok(existsSync(report), `viewers.md is missing ${contract}`);
  return readFileSync(report, 'utf8');
}

function sections(markdown, level) {
  const headings = new RegExp(`^#{${level}} (.+)$`, 'm');
  const blocks = markdown.split(headings).slice(1);
  const result = new Map();
  for (let i = 0; i < blocks.length; i += 2) {
    const heading = blocks[i].trim().replace(/^`(.*)`$/, '$1');
    assert.ok(!result.has(heading), `Duplicate heading ${heading}`);
    result.set(heading, blocks[i + 1].trim());
  }
  return result;
}

function moduleSections(markdown) {
  const result = sections(markdown, 2);
  for (const path of modules) assert.ok(result.has(path), `Missing audit section for ${path}`);
  return result;
}

function rows(markdown, header) {
  return markdown.split('\n')
    .filter((line) => line.trim().startsWith('|'))
    .map((line) => line.trim().split(/(?<!\\)\|/).slice(1, -1).map((cell) => cell.trim()))
    .filter(([first]) => first !== header && !/^:?-+:?$/.test(first));
}

function hasText(cell) {
  return /[\p{L}\p{N}]/u.test(cell ?? '');
}

function span(text) {
  const match = text.match(/^(\d+)(?:\s*[-–—]\s*(\d+))?$/);
  assert.ok(match, `Expected one source line or an inclusive source range, received ${text}`);
  return [Number(match[1]), Number(match[2] ?? match[1])];
}

function includesLine([start, end], line) {
  return start <= line && line <= end;
}

function sourceReferences(markdown) {
  const pattern = /(site\/js\/[\w-]+\.js)(?:#L|:)(\d+)(?:\s*[-–—]\s*L?(\d+))?/g;
  return [...markdown.matchAll(pattern)].map(([, path, start, end]) => ({
    path,
    range: [Number(start), Number(end ?? start)],
  }));
}

test('covers the four viewer modules and explains how to read each file', () => {
  const markdown = readReport('the four audit sections and their reading order');
  const reports = moduleSections(markdown);
  assert.deepEqual([...reports.keys()].filter((heading) => /^site\/.*\.js$/.test(heading)).sort(), modules);

  for (const path of modules) {
    const grouping = sections(reports.get(path), 3).get('Группировка и порядок чтения');
    assert.ok(hasText(grouping), `${path} needs a conclusion on grouping and reading order`);
  }
});

test('reconciles each scoped declaration with its evidence and enumerates grouped tag keys', () => {
  const markdown = readReport('evidence for the declarations in the S1 inventory');
  assert.match(markdown, /\]\(inventory\/declarations\.json\)/, 'Link to the scoped declarations and accesses');
  assert.match(markdown, /\]\(inventory\/member-accesses\.json\)/, 'Link to additional property accesses');
  const reports = moduleSections(markdown);

  for (const path of modules) {
    const evidence = sections(reports.get(path), 3).get('Разбор объявлений');
    assert.ok(evidence, `${path} needs a declaration analysis table`);
    const source = execFileSync('git', ['show', `${revision}:${path}`], { cwd: repository, encoding: 'utf8' });
    const lineCount = source.trimEnd().split('\n').length;
    const entries = rows(evidence, 'Строки').map(([lines, elements, purpose, dependencies]) => {
      const [start, end] = span(lines);
      assert.ok(start >= 1 && start <= end && end <= lineCount, `${path} has out-of-bounds evidence ${lines}`);
      assert.ok(hasText(elements) && hasText(purpose) && hasText(dependencies),
        `${path}:${lines} needs elements, purpose and flow, and sources, effects and consumers`);
      return { range: [start, end], elements };
    });

    for (const declaration of inventory.filter((row) => row.path === path)) {
      const { line, column, kind, scope, name } = declaration;
      const covered = entries.filter(({ range }) => includesLine(range, line));
      assert.ok(covered.length, `${path}:${line}:${column} ${kind} ${scope} > ${name} has no audit evidence`);

      const groupedTag = path === 'site/js/tags.js' && kind === 'field' &&
        (/ID3_FIELDS|OGG_FIELDS/.test(scope) || line === 43 || line === 79);
      if (groupedTag) {
        assert.ok(covered.some(({ elements }) => elements.match(/\b\w+\b/g)?.includes(name)),
          `${path}:${line}:${column} grouped field ${name} must be named in its evidence`);
      }
    }
  }
});

test('evaluates every SOLID principle for each module and anchors actionable findings', () => {
  const reports = moduleSections(readReport('SOLID applicability and source-backed findings'));
  const findingIds = new Set();

  for (const path of modules) {
    const module = sections(reports.get(path), 3);
    const solid = module.get('SOLID');
    assert.ok(solid, `${path} needs a SOLID assessment`);
    const assessments = rows(solid, 'Принцип');
    assert.deepEqual(assessments.map(([principle]) => principle.replace(/`/g, '')).sort(),
      ['DIP', 'ISP', 'LSP', 'OCP', 'SRP'], `${path} must assess all five SOLID principles`);
    for (const [principle, applicability, rationale] of assessments) {
      assert.ok(hasText(applicability) && hasText(rationale),
        `${path} ${principle} needs an applicability level and rationale`);
    }

    const findings = module.get('Выводы');
    assert.ok(findings, `${path} needs findings about changing or retaining its structure`);
    const entries = rows(findings, 'ID');
    assert.ok(entries.length, `${path} needs at least one documented finding`);
    for (const [id, source, scenario, contract, decision] of entries) {
      const key = id.replace(/`/g, '');
      assert.match(key, /^VIEW-\d+$/, `${path} needs a stable finding ID for the refactoring plan`);
      assert.ok(!findingIds.has(key), `Duplicate viewer finding ID ${key}`);
      findingIds.add(key);
      assert.ok(sourceReferences(source ?? '').some((reference) => reference.path === path),
        `${key} needs a source reference in ${path}`);
      assert.ok(hasText(scenario) && hasText(contract) && hasText(decision),
        `${key} needs a change scenario, associated contract or dependency, and a reasoned decision`);
    }
  }
});

test('traces viewer lifetimes and cross-module contracts to their actual callers', () => {
  const markdown = readReport('source evidence for viewer lifetimes and cross-module contracts');
  const references = sourceReferences(markdown);
  const callers = [
    ['workspace', 379, 'Desktop disposes closed panes'],
    ['workspace', 431, 'Desktop reuses file viewers or constructs them'],
    ['workspace', 445, 'Desktop reveals an existing app or makes a new pane'],
    ['pocket', 169, 'Pocket disposes closed viewers'],
    ['pocket', 272, 'Pocket replaces its app pane'],
    ['pocket', 289, 'Pocket reuses its image viewer and player slots'],
    ['pocket', 467, 'Pocket takes the live video element for its overlay'],
    ['pmc', 165, 'Quick view reuses a viewer of the same kind'],
    ['pmc', 175, 'Quick view disposes its viewer on close'],
    ['pmc', 229, 'Quick view constructs its viewers'],
    ['main', 350, 'The entry point dispatches iframe messages'],
    ['media', 144, 'Playback reads tags from a download prefix'],
  ];

  for (const [file, line, behavior] of callers) {
    const path = `site/js/${file}.js`;
    assert.ok(references.some((reference) => reference.path === path && includesLine(reference.range, line)),
      `${behavior}: cite ${path}:${line}`);
  }
});
