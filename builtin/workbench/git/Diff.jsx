import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { EditorState, RangeSet, StateEffect } from '@codemirror/state';
import { EditorView, Decoration, GutterMarker, gutter, WidgetType, lineNumbers, keymap, drawSelection } from '@codemirror/view';
import { codeFolding, foldEffect, foldedRanges, unfoldEffect } from '@codemirror/language';
import { search, searchKeymap } from '@codemirror/search';
import { editorTheme } from '../editor/theme.js';
import { loadLanguage } from '../editor/languages.js';
import { GitConfirmation } from './Controls.jsx';
import { PendingReviewNotes, ReviewNotes } from './ReviewNotes.jsx';
import { Icon } from '../components/Icon.jsx';
import { message } from '../locales.js';
import { diffBlocks } from '../../../src/workbench/git/text-diff.ts';
export { diffBlocks } from '../../../src/workbench/git/text-diff.ts';

const LINE_HEIGHT = 23;
class Gap extends WidgetType {
  constructor(lines) { super(); this.lines = lines; }
  eq(other) { return this.lines === other.lines; }
  toDOM() { const node = document.createElement('div'); node.className = 'sc-wb-git-gap'; node.style.height = `${this.lines * LINE_HEIGHT}px`; return node; }
  get estimatedHeight() { return this.lines * LINE_HEIGHT; }
}

class RestoreMarker extends GutterMarker {
  constructor(index, mount) { super(); this.index = index; this.mount = mount; }
  toDOM() { const node = document.createElement('span'); node.className = 'sc-wb-hunk-action'; this.mount(node, this.index); return node; }
  destroy(node) { this.mount(node, this.index, true); }
}

// Leave three context lines on each side. All operations still use the original hunk indices.
function contextRanges(doc, blocks, side, lines) {
  if (!blocks.length) return [];
  const ranges = [];
  let start = 1;
  function add(end) {
    if (end - start < 20) return;
    ranges.push({ index: ranges.length, from: doc.line(start).from, to: doc.line(end).to });
  }
  for (const block of blocks) {
    const line = side ? block.after : block.before;
    add(line - 4);
    start = line + (side ? block.added : block.removed) + 3;
  }
  // A final newline adds an empty editor line that has no corresponding diff row.
  const last = lines.at(-1);
  if (last?.kind === 'context') add(side ? last.after : last.before);
  return ranges;
}

function ImageSide({ src, label, t }) {
  const [size, setSize] = useState('');
  useEffect(() => setSize(''), [src]);
  return <figure><figcaption>{label} · {size}</figcaption>
    {src && size !== t('gitBinary') ? <img src={src} alt={label} onError={() => setSize(t('gitBinary'))}
      onLoad={({ currentTarget }) => setSize(currentTarget.naturalWidth + ' × ' + currentTarget.naturalHeight)} /> : <small>{t('gitBinary')}</small>}</figure>;
}

export function GitDiff(props) {
  const { diff, Button, t } = props;
  const [fold, setFold] = useState(false);
  const reading = !!(props.review || props.loading || diff?.version);
  useEffect(() => setFold(false), [diff?.path, diff?.version, diff?.side]);
  const preview = useMemo(() => {
    if (!diff || diff.binary || !reading || !/\.(?:[cm]?[jt]sx?|py|go|java|json|css|rs|[ch](?:pp)?)$/i.test(diff.path)) return;
    const multiline = /[\x60]|"{3}|'{3}|\\[ \t]*\r?\n|R"|\br#*"/;
    if (multiline.test(diff.before) || multiline.test(diff.after)) return;
    const rows = [], changes = diff.lines;
    let hidden = 0;
    for (let i = 0; i < changes.length;) {
      const start = i;
      while (changes[i]?.kind === 'removed') i++;
      const middle = i;
      while (changes[i]?.kind === 'added') i++;
      if (start === i) { i++; continue; }
      const count = middle - start;
      for (let j = 0; j < Math.max(count, i - middle); j++) {
        const a = j < count ? changes[start + j] : null, b = middle + j < i ? changes[middle + j] : null;
        const trim = value => value.replace(/[ \t]+$/, '');
        if (a && b && trim(a.text) && trim(a.text) === trim(b.text) && a.text !== b.text) { hidden++; continue; }
        if (a) rows.push(a.before + ' − ' + a.text);
        if (b) rows.push(b.after + ' + ' + b.text);
      }
    }
    if (hidden) return { hidden, text: rows.join('\n') };
  }, [diff?.path, diff?.before, diff?.after, diff?.binary, reading]);
  if (!preview) return <OriginalDiff {...props} />;
  return <div className="sc-replacement-detail"><Button onClick={() => setFold(!fold)}>{t(fold ? 'showRaw' : 'foldSpaces')} · {preview.hidden}</Button>
    {fold ? <pre className="sc-folded">{preview.text}</pre> : <OriginalDiff {...props} />}</div>;
}

function OriginalDiff({ diff, target = diff?.target, review, palette, t, Button, labels, open, loading, emptyLabel = t('gitChooseFile'), restore, stage, restoring = false }) {
  const left = useRef(null), right = useRef(null), views = useRef([]), [selection, setSelection] = useState(null);
  const [deletion, setDeletion] = useState(null);
  const [arrows, setArrows] = useState([]);
  const { path, binary, before, after, beforeStart, afterStart } = diff || {};
  const beforeLabel = t('gitBefore'), afterLabel = t('gitAfter');
  // 外窗快照会复制对象；原文、路径和行号不变时保留搜索、选区与滚动位置。
  const blocks = useMemo(() => diff ? diffBlocks(diff.lines) : [], [path, binary, before, after, beforeStart, afterStart]);
  const selected = selection?.blocks === blocks && selection.version === diff?.version ? selection : null;
  const at = selected?.index ?? -1;
  const version = diff?.version;
  const interactive = !!open || !!review;
  const selectLines = (side, first, last, head) => {
    if (!interactive) return;
    const index = blocks.findIndex(block => {
      const start = side ? block.after : block.before;
      return first >= start && last < start + (side ? block.added : block.removed);
    });
    let line = head;
    if (!side) {
      for (const block of blocks) {
        if (block.before > head) break;
        if (head < block.before + block.removed) {
          line = block.after + Math.min(head - block.before, Math.max(0, block.added - 1));
          break;
        }
        line += block.added - block.removed;
      }
    }
    setSelection({ blocks, version, index, line });
  };
  useEffect(() => {
    if (!diff || diff.binary || !left.current) return;
    let disposed = false;
    const paired = [];
    const reveal = index => {
      if (disposed) return;
      views.current.forEach((view, side) => {
        const range = paired[side][index];
        if (range) view.dispatch({ effects: unfoldEffect.of(range) });
      });
    };
    views.current = [left, right].map((parent, side) => {
      const state = EditorState.create({ doc: side ? diff.after : diff.before, extensions: [
        codeFolding({
          preparePlaceholder(state, range) {
            return { index: range.index,
              count: state.doc.lineAt(range.to).number - state.doc.lineAt(range.from).number + 1 };
          },
          placeholderDOM(view, click, { index, count }) {
            const button = document.createElement('button');
            button.type = 'button'; button.className = 'sc-wb-unfold';
            button.textContent = message(t, 'gitExpandContext', { count });
            button.onclick = () => { reveal(index); view.focus(); };
            return button;
          },
        }),
        EditorView.updateListener.of(update => {
          if (!update.selectionSet) return;
          const { doc, selection } = update.state;
          const { from, to, head } = selection.main;
          const first = doc.lineAt(from).number, last = doc.lineAt(Math.max(from, to - 1)).number;
          selectLines(side, first, last, head === to ? last : first);
          if (foldedRanges(update.state).size === foldedRanges(update.startState).size) return;
          // Searching inside a folded range opens it in both panes.
          const pos = update.state.selection.main.head;
          const index = paired[side].findIndex(range => pos >= range.from && pos <= range.to);
          if (index >= 0) queueMicrotask(() => reveal(index));
        }),
        EditorView.domEventHandlers({
          click(event, view) {
            if (!event.target.closest('.cm-line') || event.target.closest('button') || !view.dom.ownerDocument.getSelection()?.isCollapsed) return;
            const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
            if (pos === null) return;
            const line = view.state.doc.lineAt(pos).number;
            selectLines(side, line, line, line);
          },
        }),
        EditorState.readOnly.of(true), EditorView.editable.of(false), editorTheme(palette), lineNumbers({ formatNumber: number => String(number + (side ? diff.afterStart || 1 : diff.beforeStart || 1) - 1) }), drawSelection(), search(), keymap.of(searchKeymap),
        EditorView.theme({ '.cm-scroller': { lineHeight: `${LINE_HEIGHT}px` }, '.cm-line': { padding: '0 8px' } }),
        EditorView.contentAttributes.of({ tabindex: '0', 'aria-label': `${side ? afterLabel : beforeLabel} ${diff.path}` }),
      ] });
      paired.push(diff.lines.length >= 200 ? contextRanges(state.doc, blocks, side, diff.lines) : []);
      const marks = [];
      for (const block of blocks) {
        const line = side ? block.after : block.before, count = side ? block.added : block.removed, other = side ? block.removed : block.added;
        for (let i = 0; i < count && line + i <= state.doc.lines; i++) marks.push(Decoration.line({ class: side ? 'sc-wb-git-added' : 'sc-wb-git-removed' }).range(state.doc.line(line + i).from));
        if (other > count) {
          const next = line + count, end = next > state.doc.lines;
          marks.push(Decoration.widget({ widget: new Gap(other - count), block: true, side: end ? 1 : -1 }).range(end ? state.doc.length : state.doc.line(next).from));
        }
      }
      const extensions = [EditorView.decorations.of(Decoration.set(marks, true))];
      if (!side && restore) {
        const mount = (node, index, removed) => setArrows(previous => removed ? previous.filter(item => item.node !== node) : [...previous, { node, index }]);
        const markers = RangeSet.of(blocks.map((block, index) => new RestoreMarker(index, mount).range(state.doc.line(Math.min(state.doc.lines, block.before)).from)), true);
        extensions.push(gutter({ class: 'sc-wb-hunk-gutter', side: 'after', markers: () => markers }));
      }
      const view = new EditorView({ parent: parent.current, state: state.update({ effects: [StateEffect.appendConfig.of(extensions), ...paired[side].map(range => foldEffect.of(range))] }).state });
      // CodeMirror 默认隐藏整条边栏；右侧边栏包含可操作按钮，需要可访问。
      if (!side && restore) view.dom.querySelector('.cm-gutters-after')?.removeAttribute('aria-hidden');
      return view;
    });
    const pair = views.current;
    const handlers = pair.map((view, index) => () => {
      const other = pair[1 - index].scrollDOM;
      if (Math.abs(other.scrollTop - view.scrollDOM.scrollTop) > 1) other.scrollTop = view.scrollDOM.scrollTop;
      if (Math.abs(other.scrollLeft - view.scrollDOM.scrollLeft) > 1) other.scrollLeft = view.scrollDOM.scrollLeft;
    });
    pair.forEach((view, index) => view.scrollDOM.addEventListener('scroll', handlers[index]));
    void loadLanguage(diff.path).then(language => { if (!disposed) pair.forEach(view => view.dispatch({ effects: StateEffect.appendConfig.of(language) })); });
    return () => { disposed = true; pair.forEach((view, index) => { view.scrollDOM.removeEventListener('scroll', handlers[index]); view.destroy(); }); views.current = []; };
  }, [blocks, palette, t, beforeLabel, afterLabel, !!restore, interactive, version]);
  const move = direction => select(at < 0 ? (direction > 0 ? 0 : blocks.length - 1) : (at + direction + blocks.length) % blocks.length);
  const select = next => {
    setSelection({ blocks, version, index: next, line: blocks[next].after });
    views.current.forEach((view, side) => { const block = blocks[next], line = Math.min(view.state.doc.lines, side ? block.after : block.before); view.dispatch({ effects: EditorView.scrollIntoView(view.state.doc.line(line).from, { y: 'center' }) }); });
  };
  const openSource = () => {
    const line = selected?.line;
    open(line === undefined ? undefined : Math.min(line, views.current[1].state.doc.lines) + (afterStart || 1) - 2);
  };
  const jump = position => {
    if (position.path !== path || position.side !== review.side) return review.jump?.(position);
    const index = blocks.findIndex(block => block.before === position.before && block.after === position.after);
    if (index < 0) return false;
    select(index);
    return true;
  };
  useEffect(() => {
    if (target && review && review.version === review.current && target.path === path && target.side === review.side) jump(target);
  }, [blocks, target?.before, target?.after]);
  const pending = review && !loading && <PendingReviewNotes workbench={review.workbench} branch={review.branch} Button={Button} t={t} />;
  if (!diff) return <div className="sc-wb-git-placeholder">{pending}
    <div className="sc-wb-git-empty" role={loading ? 'status' : undefined}><span className="sc-wb-git-empty-icon"><Icon name="diff" /></span><strong>{loading ? t('loading') : emptyLabel}</strong></div>
  </div>;
  const deletesFile = review?.missingBase && review.side !== 'staged' && blocks.length === 1 && !before && !!after;
  const restoreLabel = t(deletesFile ? 'gitDeleteNewFile' : review?.side === 'staged' ? 'gitRestoreIndex'
    : review?.side === 'total' ? 'gitRestoreHead' : 'gitRestoreHunk');
  return <div className="sc-wb-git-diff"><header><strong title={diff.path}>{diff.path}</strong><span className="sc-wb-git-diff-tools"><small role="status">{at >= 0 ? `${at + 1} / ` : ''}{blocks.length} {t('gitHunks')}</small>
    <Button title={t('gitPrevious')} aria-label={t('gitPrevious')} disabled={!blocks.length} onClick={() => move(-1)}><Icon name="up" /></Button><Button title={t('gitNext')} aria-label={t('gitNext')} disabled={!blocks.length} onClick={() => move(1)}><Icon name="down" /></Button>
    {stage && !!blocks.length && <Button disabled={restoring || at < 0} onClick={() => stage(at)}>{at < 0 ? t('gitStageHunk') : message(t, 'gitStageNumberedHunk', { number: at + 1 })}</Button>}
    {open && <Button title={t('gitOpenFile')} onClick={openSource}>{t('gitOpenFile')}</Button>}</span></header>
    {review?.workbench.browser?.appendDraft && review.version && blocks.length > 0 && !diff.binary
      ? <ReviewNotes review={review} jump={jump} focused={!!target} diff={diff} block={blocks[selected ? at : 0]} Button={Button} t={t} />
      : pending}
    {diff.images ? <div className="sc-image-compare">{['before', 'after'].map((side, i) =>
      <ImageSide key={side} src={diff.images[side]} label={labels?.[i] || t(i ? 'gitAfter' : 'gitBefore')} t={t} />)}</div>
      : diff.binary ? <p className="sc-wb-git-muted">{t('gitBinary')}</p> : <div className="sc-wb-git-compare"><section><label>{labels?.[0] || t('gitBefore')}</label><div ref={left} /></section><section><label>{labels?.[1] || t('gitAfter')}</label><div ref={right} /></section></div>}
    {arrows.map(({ node, index }) => createPortal(<Button className="sc-wb-hunk-restore" title={restoreLabel} aria-label={`${restoreLabel} ${index + 1}`} disabled={restoring}
      onClick={() => deletesFile ? setDeletion({ blocks, version: review.version }) : restore?.(index)}><Icon name="arrowRight" /></Button>, node, index))}
    {restore && deletion?.blocks === blocks && deletesFile && !restoring && deletion.version === review.version &&
      <GitConfirmation input={{ action: 'deleteNewFile', path }} staged={[]} t={t} Button={Button}
        cancel={() => setDeletion(null)} accept={() => { setDeletion(null); restore(0); }} />}
  </div>;
}
