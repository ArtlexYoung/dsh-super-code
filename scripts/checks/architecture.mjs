import { readFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { filesUnder } from './identity.mjs';

// Public facades intentionally preserve their old event shapes. All new evidence readers are pure.
const facades = new Set(['src/core/tool-evidence.ts', 'src/core/host-messages.ts']);
const isolated = new Set(['src/core/tool-policy.ts', 'src/core/session-scan.ts', 'src/core/session-evidence.ts', 'src/core/evidence-reader.ts']);
export async function inspectArchitecture(root) {
  const files = (await filesUnder(root, 'src')).filter(path => path.endsWith('.ts'));
  const graph = new Map(files.map(path => [path, []])), violations = [];
  for (const file of files) {
    const ast = ts.createSourceFile(file, await readFile(join(root, file), 'utf8'), ts.ScriptTarget.Latest, true);
    const record = (specifier, typeOnly) => {
      const target = specifier.startsWith('.') ? relative(root, resolve(root, dirname(file), specifier)).replace(/\.js$/, '.ts') : specifier;
      if (isolated.has(file) && (target.startsWith('@deepseek-ai/') || target.startsWith('src/dsh/') || facades.has(target))) violations.push({ file, target });
      if (file.startsWith('src/dsh/') && facades.has(target)) violations.push({ file, target });
      if (!typeOnly && graph.has(target)) graph.get(file).push(target);
    };
    const visit = node => {
      if (ts.isImportDeclaration(node)) {
        const bindings = node.importClause?.namedBindings;
        const types = bindings && ts.isNamedImports(bindings) && bindings.elements.every(item => item.isTypeOnly) && !node.importClause?.name;
        record(node.moduleSpecifier.text, node.importClause?.isTypeOnly || types);
      }
      if (ts.isExportDeclaration(node) && node.moduleSpecifier) record(node.moduleSpecifier.text, node.isTypeOnly);
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && ts.isStringLiteral(node.arguments[0])) record(node.arguments[0].text, false);
      ts.forEachChild(node, visit);
    };
    visit(ast);
  }
  const completed = new Set(), visiting = new Set(), cycles = [];
  function walk(file, route) {
    if (visiting.has(file)) { cycles.push([...route.slice(route.indexOf(file)), file]); return; }
    if (completed.has(file)) return;
    visiting.add(file);
    for (const dependency of graph.get(file)) walk(dependency, [...route, file]);
    visiting.delete(file); completed.add(file);
  }
  for (const file of files) walk(file, []);
  return { isolated: [...isolated], compatibilityFacades: [...facades], violations, cycles };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = await inspectArchitecture(fileURLToPath(new URL('../../', import.meta.url)));
  console.log(JSON.stringify(report));
  if (report.violations.length || report.cycles.length) process.exitCode = 1;
}
