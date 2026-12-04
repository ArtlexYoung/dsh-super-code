import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, showTooltip } from '@codemirror/view';
import { mapThread, hasMark } from './selection-state.js';

export const refreshMarks = StateEffect.define();

const searchSelection = StateField.define({
  create: () => false,
  update(previous, transaction) {
    return transaction.selection ? transaction.isUserEvent('select.search') || transaction.isUserEvent('input.replace') : previous;
  },
});

class ConversationMark extends WidgetType {
  constructor(thread, open, t) { super(); this.id=thread.id; this.pinned=thread.pinned; this.open=open; this.t=t; }
  eq(other) { return other.id===this.id && other.pinned===this.pinned; }
  toDOM() {
    const wrapper=document.createElement('span'); wrapper.className='selection-mark';
    const button=document.createElement('button'); button.type='button'; button.textContent='◌';
    wrapper.classList.toggle('pinned',this.pinned);
    button.title=this.t('selection'); button.setAttribute('aria-label',button.title);
    button.onpointerdown=event=>event.preventDefault(); button.onclick=()=>this.open(this.id);
    wrapper.append(button); return wrapper;
  }
  ignoreEvent() { return true; }
}

export function selectionExtension(threads, open, select, t) {
  const marked = (items, length) => {
    const threads = items.filter(thread => !thread.unchecked && thread.to <= length).map(thread => ({ ...thread }));
    const decorations = Decoration.set(threads.filter(hasMark).map(thread => Decoration.widget({ widget: new ConversationMark(thread, open, t), side: 1 }).range(thread.to)), true);
    return { threads, decorations };
  };
  const marks=StateField.define({
    create:state=>marked(threads,state.doc.length),
    update(value,transaction) {
      let items=transaction.docChanged?value.threads.map(thread=>mapThread(thread,transaction.changes)):value.threads;
      for(const effect of transaction.effects) if(effect.is(refreshMarks)) items=effect.value;
      return items===value.threads?value:marked(items,transaction.state.doc.length);
    },
    provide:field=>EditorView.decorations.from(field,value=>value.decorations),
  });
  const createSelectionActions = () => {
      const dom=document.createElement('div'); dom.className='selection-actions';
      for (const [mode, label] of [['ask', 'selectionAction'], ['translate', 'translate']]) {
        const button=document.createElement('button'); button.type='button'; button.className='selection-action'; button.textContent=t(label);
        button.title=t(label); button.onpointerdown=event=>event.preventDefault(); button.onclick=()=>{ void select(mode); }; dom.append(button);
      }
      return {dom};
  };
  const selected=showTooltip.compute(['selection', searchSelection],state=>{
    const range=state.selection.main;
    if(range.empty || state.field(searchSelection))return null;
    return {pos:range.to,above:true,arrow:false,create:createSelectionActions};
  });
  return [marks,searchSelection,selected];
}
