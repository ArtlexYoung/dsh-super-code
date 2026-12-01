import { syntaxTree } from '@codemirror/language';
import { Decoration, ViewPlugin } from '@codemirror/view';

const declarations = /^(?:Function(?:Declaration|Definition|Decl|Item)|Method(?:Declaration|Decl|Definition)|ConstructorDeclaration)$/;
const separator = Decoration.line({ class: 'cm-method-separator' });

function separators(view) {
  const tree = syntaxTree(view.state), lines = new Set();
  for (const { from, to } of view.visibleRanges) tree.iterate({ from, to, enter(node) {
    if (node.to <= from || node.to > to || !declarations.test(node.name)) return;
    lines.add(view.state.doc.lineAt(node.to - 1).from);
  } });
  return Decoration.set([...lines].map(from => separator.range(from)), true);
}

export const methodSeparators = ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = separators(view); }
  update(update) {
    if (update.docChanged || update.viewportChanged || syntaxTree(update.startState) !== syntaxTree(update.state)) this.decorations = separators(update.view);
  }
}, { decorations: plugin => plugin.decorations });
