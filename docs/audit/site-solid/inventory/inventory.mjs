import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, isDeepStrictEqual } from 'node:util';
import { runInThisContext } from 'node:vm';

const base = 'd9d9c6a93f38924aeedc9bc2ba157658e6f40338';
const functionTypes = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);
const classTypes = new Set(['ClassDeclaration', 'ClassExpression']);
// These writes add a field to an existing site-owned object through an alias.
const aliasFields = {
  'site/js/main.js:148:10': { receiver: 'node', name: 'hit', aliases: ['node'] },
  'site/js/pocket.js:651:10': { receiver: 'pm', name: 'drag', aliases: ['pm'] },
  'site/js/pocket.js:704:9': { receiver: 'd', name: 'point', aliases: ['d', 'down'] },
  'site/js/widgets.js:36:11': { receiver: 'hit', name: 'accessible', aliases: ['hit'] },
};
const tagFields = {
  'site/js/tags.js:43:42': 'ID3_FIELDS',
  'site/js/tags.js:79:45': 'OGG_FIELDS',
};
const blockTypes = new Set(['BlockStatement', 'CatchClause', 'ForStatement', 'ForInStatement', 'ForOfStatement', 'SwitchStatement', 'StaticBlock']);

function loadParser() {
  // Use the Acorn copy shipped in the local Node binary. Never evaluate the audited source.
  const source = process.binding('natives')['internal/deps/acorn/acorn/dist/acorn'];
  if (!source) throw new Error('This Node build does not include Acorn. Use the official Node v26.13.1 binary.');
  const exports = {};
  runInThisContext('(function (exports, module) { ' + source + '\n})')(exports, { exports });
  return exports.parse;
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8' });
}

function children(node) {
  return Object.entries(node).flatMap(([key, value]) =>
    (Array.isArray(value) ? value : [value])
      .filter((child) => child?.type)
      .map((child) => [key, child]));
}

function location(node) {
  return node.loc.start.line + ':' + (node.loc.start.column + 1);
}

function scope(parent, name, node, type = 'block') {
  const label = parent ? parent.label + ' > ' + name + '@' + location(node) : 'module';
  return { label, parent, type, bindings: new Map(), instance: parent?.instance };
}

function findBinding(frame, name) {
  for (; frame; frame = frame.parent) {
    if (frame.bindings.has(name)) return frame.bindings.get(name);
  }
}

function accessMode(parent, key) {
  if (parent?.type === 'AssignmentExpression' && key === 'left') {
    return parent.operator === '=' ? 'write' : 'read/write';
  }
  if (parent?.type === 'UpdateExpression') return 'read/write';
  if (parent?.type === 'UnaryExpression' && parent.operator === 'delete') return 'delete';
  if ((parent?.type === 'ForInStatement' || parent?.type === 'ForOfStatement') && key === 'left') return 'write';
  return 'read';
}

function inspectModule(path, source, parse, reconcile) {
  const ast = parse(source, { ecmaVersion: 2025, sourceType: 'module', locations: true });
  const declarations = [];
  const accesses = [];
  const references = [];
  const names = new WeakSet();
  const writes = new Map();
  const assignedPatterns = new WeakSet();
  const instances = [];
  const module = { path, declarations, accesses, exports: new Map(), imports: [], namespaceUses: [] };

  function code(node) {
    return source.slice(node.start, node.end);
  }

  function excerpt(node) {
    const value = code(node).replace(/\s+/g, ' ').trim();
    return value.length > 96 ? value.slice(0, 95) + '…' : value;
  }

  function propertyName(node, computed) {
    if (node.type === 'PrivateIdentifier') return '#' + node.name;
    if (!computed && node.type === 'Identifier') return node.name;
    if (node.type === 'Literal') return String(node.value);
    return '[' + code(node) + ']';
  }

  function add(kind, name, node, frame, initializer) {
    const row = { path, line: node.loc.start.line, column: node.loc.start.column + 1,
      scope: frame.label, kind, name };
    if (initializer) row.initializer = excerpt(initializer);
    declarations.push(row);
    return row;
  }

  function bind(pattern, kind, frame, initializer, selector = '') {
    switch (pattern.type) {
      case 'Identifier': {
        names.add(pattern);
        const row = add(kind, pattern.name, pattern, frame, initializer);
        if (selector) row.selector = selector;
        frame.bindings.set(pattern.name, row);
        return row;
      }
      case 'AssignmentPattern': {
        bind(pattern.left, kind, frame, initializer, selector);
        // The destructured leaf may have both a source and an independent fallback.
        if (pattern.left.type === 'Identifier') frame.bindings.get(pattern.left.name).default = excerpt(pattern.right);
        break;
      }
      case 'RestElement':
        bind(pattern.argument, kind, frame, initializer, selector + '…');
        break;
      case 'ArrayPattern':
        pattern.elements.forEach((item, index) => {
          if (item) bind(item, kind, frame, initializer, selector + '[' + index + ']');
        });
        break;
      case 'ObjectPattern':
        for (const prop of pattern.properties) {
          if (prop.type === 'RestElement') bind(prop, kind, frame, initializer, selector);
          else bind(prop.value, kind, frame, initializer, selector + '.' + propertyName(prop.key, prop.computed));
        }
        break;
      default:
        throw new Error('Unhandled binding ' + pattern.type + ' at ' + path + ':' + location(pattern));
    }
  }

  function visit(node, frame, parent, key, objectScope = '') {
    if (node.type === 'ExportNamedDeclaration' && node.declaration) {
      const before = declarations.length;
      visit(node.declaration, frame, node, 'declaration');
      for (const row of declarations.slice(before)) {
        if (frame.bindings.get(row.name) === row) module.exports.set(row.name, row);
      }
      return;
    }

    if (node.type === 'ImportDeclaration') {
      for (const specifier of node.specifiers) {
        const row = bind(specifier.local, 'import', frame, node.source);
        const imported = specifier.imported?.name ?? (specifier.type === 'ImportNamespaceSpecifier' ? '*' : 'default');
        row.imported = imported;
        module.imports.push({ row, imported, source: node.source.value });
      }
      return;
    }

    if (classTypes.has(node.type)) {
      const name = node.id?.name ?? (parent?.type === 'VariableDeclarator' ? code(parent.id) : '(anonymous class)');
      const row = add('class', name, node.id ?? node, frame, node.superClass);
      if (node.type === 'ClassDeclaration' && node.id) frame.bindings.set(name, row);
      if (node.superClass) visit(node.superClass, frame, node, 'superClass');
      const inner = scope(frame, name, node, 'class');
      if (node.id) inner.bindings.set(name, row);
      inner.instance = { fields: new Map(), methods: new Map(), pending: [] };
      instances.push(inner.instance);
      visit(node.body, inner, node, 'body');
      return;
    }

    if (node.type === 'MethodDefinition' || node.type === 'PropertyDefinition') {
      const name = propertyName(node.key, node.computed);
      if (node.computed) visit(node.key, frame, node, 'key');
      if (node.type === 'MethodDefinition') {
        visit(node.value, frame, node, 'value');
      } else {
        const row = add('field', name, node.key, frame, node.value);
        if (node.static) row.static = true;
        else frame.instance.fields.set(name, row);
        if (node.value) visit(node.value, frame, node, 'value', name);
      }
      return;
    }

    if (functionTypes.has(node.type)) {
      const method = parent?.type === 'MethodDefinition' || (parent?.type === 'Property' && (parent.method || parent.kind !== 'init'));
      const assigned = parent?.type === 'VariableDeclarator' && parent.id.type === 'Identifier';
      const member = parent?.type === 'AssignmentExpression' && parent.left.type === 'MemberExpression';
      const name = method ? propertyName(parent.key, parent.computed)
        : node.id?.name ?? (assigned ? parent.id.name : member ? code(parent.left) : '(anonymous)');
      const kind = method ? 'method' : node.type === 'FunctionDeclaration' || assigned || node.id ? 'function' : 'callback';
      const row = add(kind, name, method ? parent.key : node.id ?? node, frame);
      if (node.async) row.async = true;
      if (node.generator) row.generator = true;
      if (method && parent.kind !== 'method' && parent.kind !== 'init') row.form = parent.kind;
      if (parent?.type === 'MethodDefinition' && parent.static) row.static = true;
      if (parent?.type === 'MethodDefinition' && !parent.static) frame.instance.methods.set(name, row);
      if (node.type === 'FunctionDeclaration' && node.id) frame.bindings.set(name, row);
      const inner = scope(frame, name, node, 'function');
      if (node.id) inner.bindings.set(node.id.name, row);
      if (node.type !== 'ArrowFunctionExpression' && parent?.type !== 'MethodDefinition') inner.instance = null;
      if (parent?.static) inner.instance = null;
      for (const param of node.params) {
        bind(param, 'parameter', inner);
        visit(param, inner, node, 'params');
      }
      visit(node.body, inner, node, 'body');
      return;
    }

    if (blockTypes.has(node.type)) {
      frame = scope(frame, node.type === 'BlockStatement' ? 'block' : node.type, node);
      if (node.type === 'CatchClause' && node.param) bind(node.param, 'parameter', frame);
    }

    if (node.type === 'VariableDeclaration') {
      let bindingFrame = frame;
      if (node.kind === 'var') {
        while (bindingFrame.type === 'block') bindingFrame = bindingFrame.parent;
      }
      for (const item of node.declarations) {
        const inLoop = parent?.type === 'ForOfStatement' || parent?.type === 'ForInStatement';
        bind(item.id, node.kind === 'const' ? 'constant' : 'variable', bindingFrame, item.init ?? (inLoop ? parent.right : null));
        visit(item.id, frame, item, 'id');
        if (item.init) visit(item.init, frame, item, 'init', code(item.id));
      }
      return;
    }

    if (node.type === 'ObjectExpression') {
      const assignTarget = parent?.type === 'CallExpression' && code(parent.callee) === 'Object.assign' &&
        parent.arguments.indexOf(node) > 0 ? parent.arguments[0] : null;
      const inner = scope(frame, objectScope || 'object', node, 'object');
      for (const item of node.properties) {
        if (item.type === 'SpreadElement') {
          visit(item, inner, node, 'properties');
          continue;
        }
        const name = propertyName(item.key, item.computed);
        if (item.computed) visit(item.key, inner, item, 'key');
        if (!item.method && item.kind === 'init') {
          const row = add('field', name, item.key, inner, item.value);
          if (assignTarget) row.copiedTo = excerpt(assignTarget);
        }
        visit(item.value, inner, item, 'value', name);
      }
      return;
    }

    if (node.type === 'Property') {
      if (node.computed) visit(node.key, frame, node, 'key');
      visit(node.value, frame, node, 'value');
      return;
    }

    if (node.type === 'AssignmentPattern') {
      visit(node.left, frame, node, 'left');
      visit(node.right, frame, node, 'right');
      return;
    }

    if (node.type === 'AssignmentExpression' && (node.left.type === 'ArrayPattern' || node.left.type === 'ObjectPattern')) {
      function markTargets(pattern) {
        assignedPatterns.add(pattern);
        if (pattern.type === 'ArrayPattern') pattern.elements.filter(Boolean).forEach(markTargets);
        if (pattern.type === 'ObjectPattern') {
          pattern.properties.forEach((prop) => markTargets(prop.type === 'RestElement' ? prop : prop.value));
        }
        if (pattern.type === 'AssignmentPattern') markTargets(pattern.left);
        if (pattern.type === 'RestElement') markTargets(pattern.argument);
      }
      markTargets(node.left);
    }

    if (node.type === 'MemberExpression') {
      const { object, property, computed } = node;
      const mode = assignedPatterns.has(node) ? 'write' : accessMode(parent, key);
      const name = propertyName(property, computed);
      const entry = { path, at: location(property), scope: frame.label, receiver: excerpt(object), name, mode };
      accesses.push(entry);
      if (mode === 'write' || mode === 'read/write') writes.set(path + ':' + entry.at, { entry, property, frame, initializer: parent.right });
      if (object.type === 'ThisExpression' && frame.instance) {
        frame.instance.pending.push({ entry, property, frame, initializer: mode === 'write' || mode === 'read/write' ? parent.right : null });
      }
      if (object.type === 'Identifier') module.namespaceUses.push({ object, frame, entry });
      visit(object, frame, node, 'object');
      if (computed) visit(property, frame, node, 'property');
      return;
    }

    if (node.type === 'Identifier' && !names.has(node)) {
      if (node === parent?.label || parent?.type === 'MetaProperty' || parent?.type === 'ExportSpecifier') return;
      references.push({ node, frame, mode: assignedPatterns.has(node) ? 'write' : accessMode(parent, key) });
    }

    for (const [childKey, child] of children(node)) {
      visit(child, frame, node, childKey, node.type === 'AssignmentExpression' && childKey === 'right' ? code(node.left) : '');
    }
  }

  const root = scope(null, 'module', ast, 'module');
  visit(ast, root);

  for (const { node, frame, mode } of references) {
    const row = findBinding(frame, node.name);
    if (row) addUse(row, path + ':' + location(node), mode);
  }

  for (const { fields, methods, pending } of instances) {
    pending.sort((a, b) => a.property.start - b.property.start);
    for (const { entry, property, frame, initializer } of pending) {
      if (initializer && !fields.has(entry.name) && !methods.has(entry.name)) {
        const row = add('field', entry.name, property, frame, initializer);
        row.receiver = 'this';
        fields.set(entry.name, row);
      }
    }
    for (const { entry } of pending) {
      const row = fields.get(entry.name) ?? methods.get(entry.name);
      if (row && !(row.receiver && row.line + ':' + row.column === entry.at)) {
        addUse(row, path + ':' + entry.at, entry.mode);
      }
    }
  }

  if (reconcile) {
    for (const [site, { receiver, name, aliases }] of Object.entries(aliasFields)) {
      if (!site.startsWith(path + ':')) continue;
      const write = writes.get(site);
      if (!write || write.entry.receiver !== receiver || write.entry.name !== name) {
        throw new Error('Review the field addition at ' + site);
      }
      const { property, frame, initializer, entry } = write;
      const row = add('field', name, property, frame, initializer);
      row.receiver = receiver;
      for (const candidate of accesses) {
        if (candidate !== entry && candidate.name === name && aliases.includes(candidate.receiver)) {
          addUse(row, path + ':' + candidate.at, candidate.mode);
        }
      }
    }

    for (const [site, table] of Object.entries(tagFields)) {
      if (!site.startsWith(path + ':')) continue;
      const write = writes.get(site);
      const targets = new Set(declarations.filter((row) => row.kind === 'field' && row.scope.startsWith('module > ' + table + '@'))
        .map((row) => row.initializer.slice(1, -1)));
      if (!write || write.entry.receiver !== 'tags' || write.entry.name !== '[key]' || !targets.size) {
        throw new Error('Review the computed tag fields at ' + site);
      }
      const { property, frame, initializer } = write;
      for (const name of targets) {
        const row = add('field', name, property, frame, initializer);
        row.receiver = 'tags';
        row.keySource = table;
        for (const entry of accesses) {
          if (entry.receiver === 'tags' && entry.name === name) addUse(row, path + ':' + entry.at, entry.mode);
        }
      }
    }
  }

  for (const item of module.namespaceUses) item.binding = findBinding(item.frame, item.object.name);
  return module;
}

function addUse(row, at, mode) {
  row.uses ??= {};
  row.uses[mode] ??= [];
  row.uses[mode].push(at);
}

function crossModuleUses(modules) {
  const byPath = new Map(modules.map((item) => [resolve(item.path), item]));
  for (const module of modules) {
    for (const { row, imported, source } of module.imports) {
      const target = byPath.get(resolve(module.path, '..', source));
      if (!target) continue;
      if (imported === '*') {
        for (const { binding, entry } of module.namespaceUses) {
          const exported = binding === row && target.exports.get(entry.name);
          if (exported) addUse(exported, module.path + ':' + entry.at, entry.mode);
        }
      } else {
        const exported = target.exports.get(imported);
        if (!exported) continue;
        for (const [mode, locations] of Object.entries(row.uses ?? {})) {
          for (const at of locations) addUse(exported, at, mode);
        }
      }
    }
  }
}

function build(revision) {
  const files = git('ls-tree', '-rz', '--name-only', revision, '--', 'site').split('\0').filter(Boolean);
  if (!files.length) throw new Error('No tracked files in site at ' + revision);
  const parse = loadParser();
  const modules = files.filter((path) => path.endsWith('.js'))
    .map((path) => inspectModule(path, git('show', revision + ':' + path), parse, revision === base));
  crossModuleUses(modules);
  return {
    'files.json': files,
    'declarations.json': modules.flatMap(({ declarations }) =>
      declarations.sort((a, b) => a.line - b.line || a.column - b.column)),
    'member-accesses.json': modules.flatMap(({ accesses }) => accesses),
  };
}

function description(row) {
  if (typeof row === 'string') return row;
  return row.path + ':' + (row.at ?? row.line + ':' + row.column) + ' ' +
    [row.kind, row.name, row.scope].filter(Boolean).join(' ');
}

function check(name, actual, expected) {
  if (isDeepStrictEqual(actual, expected)) return;
  if (!Array.isArray(actual)) throw new Error(name + ' must contain an array');
  const labels = new Set(actual.map(description));
  const missing = expected.find((row) => !labels.has(description(row)));
  if (missing) throw new Error(name + ' missing ' + description(missing));
  const index = expected.findIndex((row, i) => !isDeepStrictEqual(row, actual[i]));
  if (index !== -1) throw new Error(name + ' differs at ' + description(expected[index]));
  throw new Error(name + ' has an extra row: ' + description(actual[expected.length]));
}

try {
  const { positionals: [command], values } = parseArgs({
    allowPositionals: true,
    options: { revision: { type: 'string', default: base }, output: { type: 'string', default: fileURLToPath(new URL('.', import.meta.url)) } },
  });
  if (command !== 'generate' && command !== 'check') throw new Error('Use generate or check [--revision REV] [--output DIRECTORY]');
  const revision = git('rev-parse', '--verify', '--end-of-options', values.revision + '^{commit}').trim();
  const inventory = build(revision);
  if (command === 'generate') mkdirSync(values.output, { recursive: true });
  for (const [name, rows] of Object.entries(inventory)) {
    const file = resolve(values.output, name);
    if (command === 'generate') writeFileSync(file, '[\n' + rows.map((row) => '  ' + JSON.stringify(row)).join(',\n') + '\n]\n');
    else check(name, JSON.parse(readFileSync(file, 'utf8')), rows);
  }
  console.log(command + ' ' + revision + ' - ' + inventory['files.json'].length + ' files, ' +
    inventory['declarations.json'].length + ' declarations, ' + inventory['member-accesses.json'].length + ' member accesses');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
