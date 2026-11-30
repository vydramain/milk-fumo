import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const reportFile = new URL('entrypoints.md', import.meta.url);
const inventory = new URL('inventory/', import.meta.url);
const revision = 'd9d9c6a93f38924aeedc9bc2ba157658e6f40338';
const modules = ['site/js/main.js', 'site/js/view.js'];
const pages = ['site/index.html', 'site/error.html'];
const icons = ['site/favicon-16.png', 'site/favicon-32.png'];
const scope = [...modules, ...pages, ...icons];

function readInventory(name) {
  return JSON.parse(readFileSync(new URL(name, inventory), 'utf8'));
}

function readReport() {
  assert.ok(existsSync(reportFile), 'Отсутствует отчёт entrypoints.md');
  return readFileSync(reportFile, 'utf8').replaceAll('\r\n', '\n');
}

function sections(report) {
  const headings = [...report.matchAll(/^## (.+)$/gm)];
  return new Map(headings.map(([heading, title], index) => {
    const start = headings[index].index + heading.length;
    const end = headings[index + 1]?.index;
    return [title.trim().replace(/^`(.*)`$/, '$1'), report.slice(start, end)];
  }));
}

function sectionFor(byPath, path) {
  const section = byPath.get(path);
  assert.ok(section, `Нет раздела для ${path}`);
  return section;
}

function tableRows(markdown) {
  return markdown.split('\n')
    .filter((line) => line.trim().startsWith('|'))
    .map((line) => line.trim().split(/(?<!\\)\|/).slice(1, -1).map((cell) => cell.trim()));
}

function evidenceGroups(section) {
  return tableRows(section).flatMap(([span, elements = '', analysis = '']) => {
    const range = /^`?(\d+)(?:[-–](\d+))?`?$/.exec(span);
    if (!range || !analysis) return [];
    const [, first, last = first] = range;
    const names = new Set([...elements.matchAll(/`([^`]+)`/g)].map(([, name]) => name));
    return [{ first: Number(first), last: Number(last), names }];
  });
}

function assertIncludes(text, items, context) {
  for (const item of items) assert.ok(text.includes(item), `${context}: отсутствует ${item}`);
}

test('указывает ревизию и раздел для каждого файла S2 из реестра', () => {
  const report = readReport();
  const byPath = sections(report);
  const paths = readInventory('files.json');
  assert.ok(report.includes(revision), 'Не указана базовая ревизия аудита');
  assertIncludes(report, ['inventory/declarations.json', 'inventory/member-accesses.json'], 'Связь с реестром S1');

  for (const path of scope) {
    assert.ok(paths.includes(path), `${path} отсутствует в реестре S1`);
    sectionFor(byPath, path);
  }
});

for (const path of modules) {
  test(`покрывает все объявления ${path} по имени и месту в реестре`, () => {
    const groups = evidenceGroups(sectionFor(sections(readReport()), path));
    const declarations = readInventory('declarations.json').filter((row) => row.path === path);
    assert.ok(declarations.length, `Реестр S1 не содержит объявлений ${path}`);
    const missing = declarations.filter(({ line, name }) => !groups.some(({ first, last, names }) =>
      first <= line && line <= last && names.has(name)));
    const details = missing.slice(0, 8).map(({ line, column, kind, name }) =>
      `${path}:${line}:${column} ${kind} ${name}`).join('\n');
    assert.equal(missing.length, 0, `Пропущено объявлений: ${missing.length}\n${details}`);
  });
}

test('прослеживает кадр, ввод, фокус, DOM-контролы и адрес до браузерных контрактов', () => {
  const report = readReport();
  const byPath = sections(report);
  const [main, view] = modules.map((path) => sectionFor(byPath, path));
  assertIncludes(main, ['requestAnimationFrame', 'pointercancel', 'fullscreenchange',
    'preventScroll', 'aria-selected', 'location.search'], modules[0]);
  assertIncludes(view, ['replaceState', 'location.pathname', 'location.search'], modules[1]);
  assertIncludes(report, ['popstate'], 'История навигации');
});

test('разбирает применение SOLID и порядок чтения каждого файла S2', () => {
  const byPath = sections(readReport());
  for (const path of scope) {
    const section = sectionFor(byPath, path);
    const principles = new Map(tableRows(section).map(([name, assessment]) =>
      [name.replaceAll('`', ''), assessment]));
    for (const principle of ['SRP', 'OCP', 'LSP', 'ISP', 'DIP']) {
      assert.match(principles.get(principle) ?? '', /\p{L}{2,}\s+\p{L}{2,}/u,
        `${path}: требуется оценка принципа ${principle} с обоснованием`);
    }
    assert.match(section, /^### Порядок чтения[ \t]*\n(?:[ \t]*\n)*[^#\s][^\n]*/m,
      `${path}: отсутствует вывод о порядке чтения`);
  }
});

test('привязывает замечания к исходникам, сценариям, контрактам и решениям', () => {
  const report = readReport();
  const findings = tableRows(report).flatMap(([label, ...details]) => {
    const id = /\bS2-\d+\b/i.exec(label)?.[0];
    return id ? [{ id, details }] : [];
  });
  assert.ok(findings.length > 0, 'Нет замечаний с идентификаторами S2');
  assert.equal(new Set(findings.map(({ id }) => id.toLowerCase())).size, findings.length,
    'Идентификаторы замечаний S2 должны различаться');

  for (const { id, details } of findings) {
    const [location = '', scenario = '', dependency = '', solution = ''] = details;
    assert.match(location, /site\/[\w/.-]+(?::\d+|#L\d+)/, `${id}: отсутствует место в исходнике`);
    assert.ok(/\p{L}/u.test(scenario), `${id}: отсутствует сценарий изменения`);
    assert.ok(/\p{L}/u.test(dependency), `${id}: отсутствует контракт или зависимость`);
    assert.ok(/\p{L}/u.test(solution), `${id}: отсутствует решение с обоснованием`);
  }

  for (const [file, line] of [['workspace', 150], ['pocket', 225], ['widgets', 36], ['paint', 125]]) {
    assert.match(report, new RegExp(`site/js/${file}\\.js(?::|#L)${line}\\b`),
      `Отсутствует ссылка на фактическое обращение site/js/${file}.js:${line}`);
  }
});

test('разбирает CSS, точки подключения иконок и модулей обеих страниц', () => {
  const byPath = sections(readReport());
  const [index, error] = pages.map((path) => sectionFor(byPath, path));
  const shared = ['#screen', '#canvas-controls', 'canvas:focus-visible', 'pointer-events',
    'touch-action', 'overflow', '(hover: none)', '(pointer: coarse)'];
  assertIncludes(index, [...shared, '#canvas-controls :focus-visible', '::-webkit-slider-thumb',
    '::-moz-range-thumb'], pages[0]);
  assertIncludes(error, [...shared, '#fallback', 'meta[name="error"]'], pages[1]);

  for (const resource of ['js/main.js', 'favicon-16.png', 'favicon-32.png']) {
    assert.ok(index.includes('`' + resource + '`'), `${pages[0]}: отсутствует относительный URL ${resource}`);
    assert.ok(error.includes('`/' + resource + '`'), `${pages[1]}: отсутствует URL от корня /${resource}`);
  }

  for (const [icon, dimensions] of [[icons[0], '16x16'], [icons[1], '32x32']]) {
    const section = sectionFor(byPath, icon);
    assertIncludes(section, [...pages, dimensions], icon);
    assert.match(section, /иконк|значок|favicon/i, `${icon}: отсутствует назначение ресурса`);
  }
});
