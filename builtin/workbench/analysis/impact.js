import { mayContain } from './text-filter.js';
import { modulePath } from './bindings.js';
import { parseSource } from './source-info.js';

const script = /\.[mc]?[jt]sx?$/;
function relativeModule(from, target, original) {
  const a = from.split('/').slice(0, -1), b = target.split('/');
  while (a.length && a[0] === b[0]) { a.shift(); b.shift(); }
  let path = (a.length ? '../'.repeat(a.length) : './') + b.join('/');
  if (!script.test(original)) path = path.replace(script, '');
  if (/\.[mc]?js$/.test(original) && /\.ts$/.test(path)) path = path.slice(0, -3) + original.slice(original.lastIndexOf('.'));
  return path;
}

// Only static declarations parsed by the language service. Never rewrite string literals.
export async function importPreview(index, from, to, signal) {
  if (!script.test(to) || !script.test(from) || !to.split('/').every(part => part && part !== '.' && part !== '..')) return [];
  const rows = [];
  const moved = new Map(index.files);
  moved.set(to, moved.get(from)); moved.delete(from);
  for (const file of index.files.keys()) {
    if (!script.test(file)) continue;
    signal?.throwIfAborted();
    const filter = index.files.get(file).filter;
    if (!mayContain(filter, 'import') && !mayContain(filter, 'export')) continue;
    const value = await index.load(file, true, signal);
    if (!value || !value.text.includes('import') && !value.text.includes('export')) continue;
    const { tree } = await parseSource(file, value.text);
    for (let node = tree?.topNode.firstChild; node; node = node.nextSibling) {
      if (!['ImportDeclaration', 'ExportDeclaration'].includes(node.name)) continue;
      const literal = node.getChild('String');
      if (!literal) continue;
      const original = value.text.slice(literal.from + 1, literal.to - 1);
      const target = modulePath(file, original, index.files);
      if (!target || file !== from && target !== from) continue;
      const importer = file === from ? to : file, destination = target === from ? to : target;
      const next = relativeModule(importer, destination, original);
      if (next !== original && modulePath(importer, next, moved) === destination) rows.push({ file, original, next });
    }
  }
  return rows;
}

export async function directCalls(index, focus, incoming, signal) {
  const matches = new Map();
  for (const file of incoming ? index.files.keys() : [focus.file]) {
    if (!script.test(file)) continue;
    signal?.throwIfAborted();
    if (incoming && file !== focus.file && !mayContain(index.files.get(file).filter, 'import')) continue;
    const source = await index.load(file, true, signal);
    if (!source) continue;
    const { tree } = await parseSource(file, source.text);
    const calls = [];
    tree?.iterate({ enter(node) {
      if (node.name !== 'CallExpression') return;
      const callee = node.node.firstChild;
      if (callee?.name !== 'VariableName') return;
      let parent = node.node.parent;
      while (parent && !/^(FunctionDeclaration|FunctionExpression|ArrowFunction|MethodDeclaration)$/.test(parent.name)) parent = parent.parent;
      if (!parent || parent.name !== 'FunctionDeclaration') return;
      const name = parent.getChild('VariableDefinition');
      const owner = name && source.symbols.find(item => item.offset === name.from);
      if (owner) calls.push({ owner, name: source.text.slice(callee.from, callee.to), offset: callee.from });
    } });
    for (const call of calls) {
      if (!incoming && call.owner.offset !== focus.offset) continue;
      if (!source.bindings.some(binding => binding.name === call.name) && !source.imports.some(item => item.local === call.name)) continue;
      const targets = await index.resolve(file, call.name, call.offset, signal);
      if (targets.length !== 1 || targets[0].kind !== 'function') continue;
      const target = targets[0];
      if (incoming && (target.file !== focus.file || target.offset !== focus.offset)) continue;
      const match = incoming ? call.owner : target;
      matches.set(match.file + ':' + match.offset, match);
    }
  }
  return [...matches.values()];
}
