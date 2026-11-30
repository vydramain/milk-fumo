import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const sources = ['paint', 'widgets', 'theme', 'metrics', 'font', 'font_data']
  .map((name) => `site/js/${name}.js`);
const font = 'site/fonts/win55/Win55-Regular-12.ttf';
const expectedFiles = [...sources, font];
const declarations = JSON.parse(readFileSync(new URL('./inventory/declarations.json', import.meta.url), 'utf8'));
const files = JSON.parse(readFileSync(new URL('./inventory/files.json', import.meta.url), 'utf8'));
const reportFile = new URL('./rendering.md', import.meta.url);

function reportSections() {
  let report;
  try {
    report = readFileSync(reportFile, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    assert.fail('Missing rendering.md audit report');
  }
  const headings = [...report.matchAll(/^##[ \t]+`?(site\/[^\s`]+)`?[ \t]*$/gm)];
  const sections = new Map();
  for (const [index, heading] of headings.entries()) {
    const [line, path] = heading;
    assert.ok(!sections.has(path), `Duplicate audit section for ${path}`);
    sections.set(path, report.slice(heading.index + line.length, headings[index + 1]?.index));
  }
  return sections;
}

function sectionFor(sections, path) {
  const section = sections.get(path);
  assert.ok(section?.trim(), `Missing audit section for ${path}`);
  return section;
}

function references(text) {
  return [...text.matchAll(/\b(site\/[\w./-]+\.js):(\d+)(?::\d+)?(?:-(\d+)(?::\d+)?)?/g)]
    .map(([, path, start, end]) => ({ path, start: Number(start), end: Number(end ?? start) }));
}

function covers({ path, line }, ranges) {
  return ranges.some((range) => range.path === path && range.start <= line && range.end >= line);
}

test('rendering audit documents all six modules and the TTF from the inventory', () => {
  const sections = reportSections();
  for (const path of expectedFiles) {
    assert.ok(files.includes(path), `${path} is outside the audited Git inventory`);
    sectionFor(sections, path);
  }
});

test('rendering evidence covers every declaration and lists all names within each evidence group', () => {
  const sections = reportSections();
  const coverage = /^- Coverage\s+`?(site\/[\w./-]+\.js):(\d+)(?:-(\d+))?`?[ \t]+`?(\[(?:[^"\]\r\n]|"(?:[^"\\]|\\.)*")*\])`?[ \t]*(.*)$/gm;

  for (const path of sources) {
    const section = sectionFor(sections, path);
    const entries = declarations.filter((entry) => entry.path === path);
    const covered = new Set();
    for (const row of section.matchAll(coverage)) {
      const [fullRow, evidencePath, first, last, listedNames, inlineAssessment] = row;
      assert.equal(evidencePath, path, 'Evidence belongs under its source file section');
      const entriesInRange = entries.filter(({ line }) => Number(first) <= line && line <= Number(last ?? first));
      assert.ok(entriesInRange.length, `Empty or invalid evidence span ${evidencePath}:${first}-${last ?? first}`);
      const expectedNames = [...new Set(entriesInRange.map(({ name }) => name))].sort();
      assert.deepEqual(JSON.parse(listedNames).sort(), expectedNames, `Incomplete names at ${evidencePath}:${first}`);
      const nextLine = section.slice(row.index + fullRow.length).trimStart().split('\n')[0];
      assert.ok(
        /\p{L}/u.test(inlineAssessment) || (/^[^-#|]/.test(nextLine) && /\p{L}/u.test(nextLine)),
        `Missing assessment for ${evidencePath}:${first}`,
      );
      for (const entry of entriesInRange) covered.add(entry);
    }
    const missing = entries.filter((entry) => !covered.has(entry));
    const example = missing.slice(0, 6).map(({ name, line, column }) => `${name} at ${line}:${column}`).join(', ');
    assert.ok(!missing.length, `${path} leaves ${missing.length} declarations uncovered (${example})`);
  }
});

test('rendering audit assesses SOLID and reading order by file and records actionable findings', () => {
  const sections = reportSections();
  const ids = new Set();
  for (const path of expectedFiles) {
    const section = sectionFor(sections, path);
    for (const principle of ['SRP', 'OCP', 'LSP', 'ISP', 'DIP']) {
      const explanation = new RegExp(`\\b${principle}\\b[^\\n\\p{L}]*\\p{L}`, 'u');
      assert.ok(explanation.test(section), `${path} is missing the ${principle} assessment`);
    }
    assert.match(section, /(?:Порядок чтения|reading order)[^\n\p{L}]*\p{L}/iu, `${path} is missing reading guidance`);

    const findings = [...section.matchAll(/^(?:- |#{3,6} )(?:\*\*|`)?(S7-\d{2})\b/gm)];
    for (const [index, finding] of findings.entries()) {
      const [, id] = finding;
      assert.ok(!ids.has(id), `Duplicate finding ${id}`);
      ids.add(id);
      const details = section.slice(finding.index, findings[index + 1]?.index);
      const ranges = references(details);
      assert.ok(ranges.some((range) => sources.includes(range.path)), `${id} needs a source location`);
      assert.match(details, /Сценарий[^\n\p{L}]*\p{L}/iu, `${id} needs a change scenario`);
      assert.match(details, /(?:Контракт|Зависимость)[^\n\p{L}]*\p{L}/iu, `${id} needs a contract or dependency`);
      assert.match(details, /Решение[^\n\p{L}]*\p{L}/iu, `${id} needs a proposed resolution`);
    }
  }
  assert.ok(ids.size, 'Expected at least one sourced S7 finding');
});

test('theme and metrics trace actual use in each importing consumer', () => {
  const sections = reportSections();
  for (const path of ['site/js/theme.js', 'site/js/metrics.js']) {
    const ranges = references(sectionFor(sections, path));
    const locationsByConsumer = new Map();
    for (const entry of declarations.filter((entry) => entry.path === path)) {
      for (const location of Object.values(entry.uses ?? {}).flat()) {
        const [consumer, line] = location.split(':');
        if (consumer === path) continue;
        if (!locationsByConsumer.has(consumer)) locationsByConsumer.set(consumer, []);
        locationsByConsumer.get(consumer).push({ path: consumer, line: Number(line) });
      }
    }
    for (const [consumer, locations] of locationsByConsumer) {
      assert.ok(locations.some((location) => covers(location, ranges)), `${path} needs a usage reference in ${consumer}`);
    }
  }
});

test('Win55 TTF documentation traces its URL and browser font registration', () => {
  const section = sectionFor(reportSections(), font);
  const ranges = references(section);
  for (const line of [109, 112]) {
    assert.ok(covers({ path: 'site/js/font.js', line }, ranges), `TTF audit must cite site/js/font.js:${line}`);
  }
  assert.match(section, /\bFontFace\b/);
  assert.match(section, /\bdocument\.fonts\b/);
  assert.match(section, /\bWin55 UI Bitmap\b/);
});
