import { Compartment, EditorState } from '@codemirror/state';
import { ViewPlugin, keymap, runScopeHandlers, lineNumbers, highlightActiveLineGutter, highlightSpecialChars, drawSelection, dropCursor, rectangularSelection, crosshairCursor, highlightActiveLine } from '@codemirror/view';
import { indentMore, indentLess, deleteLine, toggleComment, toggleLineComment, addCursorAbove, addCursorBelow, selectGroupBackward, selectGroupForward, defaultKeymap, cursorSyntaxLeft, cursorSyntaxRight } from '@codemirror/commands';
import { acceptCompletion, startCompletion, autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete';
import { openSearchPanel, searchKeymap, highlightSelectionMatches, selectNextOccurrence, selectSelectionMatches } from '@codemirror/search';
import { indentOnInput, syntaxHighlighting, defaultHighlightStyle, bracketMatching, foldKeymap } from '@codemirror/language';
import { lintKeymap } from '@codemirror/lint';
import { showParameters } from './parameters.js';
import { openReplacePanel } from './find.js';

const CLICK_DISTANCE = 4;
export const editingCommands = {
  indent: view => acceptCompletion(view) || indentMore(view),
  outdent: indentLess, deleteLine, comment: toggleLineComment,
  caretAbove: addCursorAbove, caretBelow: addCursorBelow, nextOccurrence: selectNextOccurrence, allOccurrences: selectSelectionMatches,
  wordLeft: selectGroupBackward, wordRight: selectGroupForward,
  complete: startCompletion, find: openSearchPanel,
  parameters: showParameters,
  replace: openReplacePanel,
};

const selectionMatches = new Compartment();
const allSelectionMatches = highlightSelectionMatches({ highlightWordAroundCursor: true, maxMatches: Infinity });
const explicitSelectionMatches = highlightSelectionMatches({ maxMatches: Infinity });
const MATCH_TYPING_DELAY = 180;

// 连续输入时，光标会多次经过下一个单词的边缘。等输入停下来再标出同词，避免视口反复增删标记。
const deferCaretMatches = ViewPlugin.fromClass(class {
  constructor(view) { this.schedule(view); }
  schedule(view) {
    clearTimeout(this.timer);
    if (selectionMatches.get(view.state) !== explicitSelectionMatches) return;
    this.timer = setTimeout(() => {
      if (view.composing) return;
      view.dispatch({ selection: view.state.selection, effects: selectionMatches.reconfigure(allSelectionMatches) });
    }, MATCH_TYPING_DELAY);
  }
  update({ view, docChanged, selectionSet }) {
    if (docChanged || selectionSet) this.schedule(view);
  }
  destroy() { clearTimeout(this.timer); }
}, { eventHandlers: { compositionend(_event, view) { this.schedule(view); } } });

const caretMatches = [selectionMatches.of(allSelectionMatches), deferCaretMatches, EditorState.transactionExtender.of(transaction => {
  const typing = transaction.docChanged && transaction.newSelection.main.empty && (transaction.isUserEvent('input.type') || transaction.isUserEvent('delete'));
  if (!typing && !transaction.selection && !transaction.docChanged) return null;
  const matches = typing ? explicitSelectionMatches : allSelectionMatches;
  if (selectionMatches.get(transaction.startState) === matches) return null;
  return { effects: selectionMatches.reconfigure(matches) };
})];

// 可配置动作只保留设置中的绑定，其余编辑行为沿用 CodeMirror。
const configurable = new Set([indentMore, indentLess, deleteLine, toggleComment, toggleLineComment, addCursorAbove, addCursorBelow, selectNextOccurrence, selectSelectionMatches, startCompletion, openSearchPanel, cursorSyntaxLeft, cursorSyntaxRight]);
export const editorSetup = [
  lineNumbers(), highlightActiveLineGutter(), highlightSpecialChars(), drawSelection(), dropCursor(),
  EditorState.allowMultipleSelections.of(true), indentOnInput(), syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
  bracketMatching(), closeBrackets(), autocompletion(), rectangularSelection(), crosshairCursor(), highlightActiveLine(), caretMatches,
  keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...foldKeymap, ...completionKeymap, ...lintKeymap].filter(binding => !configurable.has(binding.run))),
];

export function workbenchKeydown(event, view) {
  if (event.defaultPrevented || event.isComposing || !view || event.target.closest('[data-workbench-dialog]')) return;
  if (runScopeHandlers(view, event, 'workbench')) event.preventDefault();
}

export function navigationPointer(event, move) {
  if (event.button !== 3 && event.button !== 4) return false;
  event.preventDefault(); move?.(event.button === 3 ? -1 : 1); return true;
}

function finishSelection(editor,pressed,pos) {
  const range=editor.state.selection.main;
  // 输入链路丢失按住移动事件时，用松开位置补齐选区，已有选择仍交给 CodeMirror。
  if(!pressed.navigate && !pressed.inside && range.empty && range.head===pressed.pos && pos!==pressed.pos) {
    editor.dispatch({selection:{anchor:pressed.pos,head:pos},userEvent:'select.pointer'});
  }
}

export function editorPointerEvents(navigate) {
  let start;
  return {
    pointerdown(event,editor) {
      start=null;
      if(event.button!==0 || event.shiftKey || event.altKey || event.detail>1)return false;
      const pos=editor.posAtCoords({x:event.clientX,y:event.clientY}),range=editor.state.selection.main;
      if(pos===null)return false;
      start={x:event.clientX,y:event.clientY,pos,doc:editor.state.doc,moved:false,navigate:event.ctrlKey||event.metaKey,inside:!range.empty && pos>=range.from && pos<=range.to};
      return false;
    },
    pointermove(event) {
      if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > CLICK_DISTANCE) start.moved=true;
      return false;
    },
    pointerup(event, editor) {
      const pressed = start; start = null;
      if (!pressed || event.button !== 0 || editor.state.doc!==pressed.doc) return false;
      const moved=pressed.moved || Math.hypot(event.clientX-pressed.x,event.clientY-pressed.y)>CLICK_DISTANCE;
      const pos = editor.posAtCoords({ x: event.clientX, y: event.clientY });
      if (pos === null) return false;
      if(!moved && pressed.navigate){editor.dispatch({selection:{anchor:pos}});navigate();return true;}
      if(moved)finishSelection(editor,pressed,pos);
      return false;
    },
    pointercancel() { start = null; return false; },
    contextmenu(event) { if (!event.ctrlKey) return false; event.preventDefault(); return true; },
  };
}
