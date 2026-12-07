import { EditorState, StateEffect, StateField, Prec, Compartment, Text } from '@codemirror/state';
import { indentUnit } from '@codemirror/language';
import { fileFormatOf } from '../editing/file-format.js';
import { EditorView, keymap, tooltips } from '@codemirror/view';
import { autocompletion, completeAnyWord } from '@codemirror/autocomplete';
import { editorSetup, editingCommands, editorPointerEvents } from './input.js';
import { loadLanguage, syntaxSuggestions } from './languages.js';
import { bindingsOf } from './preferences.js';
import { editorTheme } from './theme.js';
import { editorAppearance } from './appearance.js';
import { signatureTooltip, wordAt } from './code-info.js';
import { selectionExtension } from '../assistant/selection-extension.js';
import { stickyLines, viewportOptions } from './sticky.js';
import { folding } from './folding.js';
import { indentGuides } from './guides.js';
import { readerDocumentsExtension } from './reader.js';
import { scopeTracking } from './scope.js';
import { parameterInfo } from './parameters.js';
import { fileSearch } from './find.js';

const rememberScroll = StateEffect.define();
const scrollPosition = StateField.define({
  create: () => null,
  update(value, transaction) {
    for (const effect of transaction.effects) if (effect.is(rememberScroll)) return effect.value;
    if (transaction.selection && !transaction.selection.eq(transaction.startState.selection)) return null;
    if (!value || !transaction.docChanged) return value;
    return { ...value, effect: value.effect.map(transaction.changes), from: transaction.changes.mapPos(value.from) };
  },
});

function editorConfiguration(value) {
  return {
    keys: JSON.stringify([value.keymap, value.shortcuts]),
    theme: JSON.stringify([value.palette, value.readerMode, value.rightMargin, value.methodSeparators, editorAppearance(value)]),
    sticky: value.stickyScroll, reader: value.readerMode,
  };
}

export function createEditor({ parent, tooltipParent, index, t, changed, commands, assistant, receiving = () => false, currentFile, viewportChanged = () => {} }) {
  const fileFormat = new Compartment();
  const formatExtensions = ({ eol, indent }) => [EditorState.lineSeparator.of(eol === 'crlf' ? '\r\n' : eol === 'cr' ? '\r' : '\n'), EditorState.tabSize.of(indent === 'tabs' ? 4 : Number(indent)), indentUnit.of(indent === 'tabs' ? '\t' : ' '.repeat(Number(indent)))];
  const keys = new Compartment(), theme = new Compartment(), readonly = new Compartment(), viewport = new Compartment(), reader = new Compartment();
  const stickyHeaders = stickyLines(t, line => commands.visit({ file: currentFile(), line }));
  const viewportConfig = ({ stickyScroll, readerMode }) => stickyScroll || readerMode ? [stickyHeaders, viewportOptions.of({ stickyScroll, readerMode })] : [];
  const preferencesByState = new WeakMap();
  let view = null, configured = null, finishRestore, restoringScroll;
  const bound = () => ({ ...editingCommands, ...commands });
  async function complete(context) {
    const word = context.matchBefore(/[\p{L}\p{N}_$]+/u);
    if (!word && !context.explicit) return null;
    const file = currentFile(), seen = new Set();
    const options = [
      ...(await index.candidates(file, word?.text || '', false)).map(item => ({ label: item.name, type: item.kind, detail: `${item.file}:${item.line + 1}`, boost: 10 })),
      ...syntaxSuggestions(file, t), ...(completeAnyWord(context)?.options || []),
    ].filter(item => { if (seen.has(item.label)) return false; seen.add(item.label); return true; });
    return { from: word?.from ?? context.pos, to: wordAt(context.state.doc, context.pos).to, options, validFor: /^[\p{L}\p{N}_$]*$/u };
  }
  async function state(file, source, preferences) {
    const language = await loadLanguage(file);
    // 语言加载期间其他视图仍可编辑，构造状态时才读取文本和本视图选区。
    const { text, saved, format = fileFormatOf(text) } = source();
    const extensions = [
      editorSetup, language, scrollPosition, indentGuides, scopeTracking, theme.of(editorTheme(preferences.palette, preferences)), readonly.of(EditorState.readOnly.of(false)), tooltips({ parent: tooltipParent }), fileSearch(t),
      folding(t),
      viewport.of(viewportConfig(preferences)),
      reader.of(preferences.readerMode ? readerDocumentsExtension(file, t) : []),
      EditorView.contentAttributes.of(view => view.state.selection.ranges.some(range => !range.empty) ? { 'data-has-selection': '' } : {}),
      fileFormat.of(formatExtensions(format)),
      EditorView.contentAttributes.of({ 'aria-label': t('title') }), autocompletion(), EditorState.languageData.of(() => [{ autocomplete: complete }]),
      keys.of(Prec.highest(keymap.of(bindingsOf(preferences, bound())))),
      Prec.highest(EditorView.domEventHandlers(editorPointerEvents(commands.definition))),
      signatureTooltip(async (_route, input) => { await index.change(input.file, input.text); return index.describe(await index.resolve(input.file, input.word, input.offset)); }, currentFile, t), parameterInfo(index, currentFile, t),
      selectionExtension(assistant.threads(file), assistant.open, assistant.select, t),
      EditorView.updateListener.of(update => { if (!receiving()) assistant.update(update); changed(update); }),
      EditorView.domEventHandlers({ scroll: viewportChanged, wheel() { finishRestore?.(); }, pointerdown() { finishRestore?.(); } }),
    ];
    // 重挂载时保留文档、选区和撤销历史，重新绑定当前页面的气泡容器与事件。
    const ready = saved ? saved.update({ effects: StateEffect.reconfigure.of(extensions) }).state : EditorState.create({ doc: Text.of(text.split(/\r\n?|\n/)), extensions });
    preferencesByState.set(ready, { preferences, restored: Boolean(saved) });
    return ready;
  }
  function configure(value) {
    if (!view) return;
    const next = editorConfiguration(value);
    const effects = [];
    if (next.keys !== configured?.keys) effects.push(keys.reconfigure(Prec.highest(keymap.of(bindingsOf(value, bound())))));
    if (next.theme !== configured?.theme) effects.push(theme.reconfigure(editorTheme(value.palette, value)));
    if (next.sticky !== configured?.sticky || next.reader !== configured?.reader) effects.push(viewport.reconfigure(viewportConfig(value)));
    if (next.reader !== configured?.reader) effects.push(reader.reconfigure(value.readerMode ? readerDocumentsExtension(currentFile(), t) : []));
    if (effects.length) view.dispatch({ effects });
    configured = next;
  }
  function scrollPositionAtTop() {
    const { scrollTop, scrollLeft } = view.scrollDOM, block = view.lineBlockAtHeight(scrollTop);
    return { from: block.from, offset: Math.max(0, scrollTop - block.top), left: scrollLeft };
  }
  return {
    get view() { return view; },
    move(nextParent, nextTooltips) { parent = nextParent; tooltipParent = nextTooltips; if (view) parent.append(view.dom); },
    state,
    // 原生快照保存文档锚点，随未激活文件的事务一起映射，不按旧像素猜位置。
    capture() {
      // A rapid tab switch can capture the view before its new geometry is measured.
      const saved = restoringScroll ?? { ...scrollPositionAtTop(), effect: view.scrollSnapshot() };
      return view.state.update({ effects: rememberScroll.of(saved) }).state;
    },
    location() {
      if (!view) return;
      const { from, to } = view.state.selection.main, line = view.state.doc.lineAt(from), viewport = restoringScroll ?? scrollPositionAtTop();
      return { line: line.number - 1, character: from - line.from, length: to - from,
        viewport: { line: view.state.doc.lineAt(viewport.from).number - 1, offset: viewport.offset, left: viewport.left } };
    },
    restoreViewport(position, signal) {
      if (!position || !view || signal?.aborted) return Promise.resolve();
      finishRestore?.();
      const target = view, line = target.state.doc.line(Math.min(position.line + 1, target.state.doc.lines));
      const saved = target.state.field(scrollPosition);
      restoringScroll = {
        from: line.from, offset: position.offset, left: position.left,
        effect: saved && target.state.doc.lineAt(saved.from).number === line.number && saved.offset === position.offset && saved.left === position.left
          ? saved.effect
          : EditorView.scrollIntoView(line.from, { y: 'start', yMargin: -position.offset, x: 'start', xMargin: -position.left }),
      };
      target.dispatch({ effects: EditorView.scrollIntoView(line.from, { y: 'start', yMargin: 0 }) });
      return new Promise(resolve => {
        const finish = () => {
          signal?.removeEventListener('abort', finish);
          if (finishRestore === finish) { finishRestore = null; restoringScroll = null; }
          resolve();
        };
        finishRestore = finish; signal?.addEventListener('abort', finish, { once: true });
        const measure = write => target.requestMeasure({ read: () => target.lineBlockAt(line.from).top, write });
        const scroll = top => target.scrollDOM.scrollTo(position.left, top + position.offset);
        measure(top => {
          // 等 CodeMirror 定位左上角的行，再按它的实际尺寸恢复偏移。
          requestAnimationFrame(() => {
            if (finishRestore !== finish) return;
            scroll(top);
            // 切换后横向范围取决于新视口里的行，等它测完再确认横向偏移。
            measure(measuredTop => requestAnimationFrame(() => {
              if (finishRestore !== finish) return;
              scroll(measuredTop); finish();
            }));
          });
        });
      });
    },
    restoreCapturedViewport(signal) {
      const saved = view?.state.field(scrollPosition);
      if (saved && !configured?.reader) return this.restoreViewport({ line: view.state.doc.lineAt(saved.from).number - 1, offset: saved.offset, left: saved.left }, signal);
    },
    cancelViewportRestore() { finishRestore?.(); },
    show(state) {
      finishRestore?.();
      if (view) view.setState(state); else view = new EditorView({ parent, state });
      const { preferences, restored } = preferencesByState.get(state);
      // 新状态已包含当前偏好，只有恢复状态可能沿用旧 Compartment。
      configured = restored ? null : editorConfiguration(preferences);
      if (restored) configure(preferences);
      const savedScroll = state.field(scrollPosition);
      if (savedScroll) view.dispatch({ effects: savedScroll.effect });
      else if (state.selection.main.head !== 0) view.dispatch({ effects: EditorView.scrollIntoView(state.selection.main, { y: 'center' }) });
      else view.scrollDOM.scrollTo(0, 0);
    },
    fileFormat(value) { view?.dispatch({ effects: fileFormat.reconfigure(formatExtensions(value)) }); },
    readonly(value) {
      const readOnly = Boolean(value);
      if (view && view.state.readOnly !== readOnly) view.dispatch({ effects: readonly.reconfigure(EditorState.readOnly.of(readOnly)) });
    },
    preferences: configure,
    dispose() { finishRestore?.(); view?.destroy(); view = null; configured = null; },
  };
}
