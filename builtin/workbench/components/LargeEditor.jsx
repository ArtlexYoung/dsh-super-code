import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { restoreBlockLineEndings } from '../editing/large-buffer.js';
import { errorText, message } from '../locales.js';

export function LargeEditor({ buffer, path, version, revision, jump, saving, workbench, Button, t }) {
  const [block, select] = useState(() => jump?.block ?? workbench.readingViewport?.(path, 'large')?.block ?? buffer.block);
  const count = Math.max(1, Math.ceil(buffer.large.size / buffer.large.blockBytes));
  const active = Math.max(0, Math.min(block, count - 1));
  const [content, show] = useState(() => {
    const cached = buffer.cached?.(active);
    return cached ? { ...cached, block: active, version } : null;
  }), [error, report] = useState('');
  const editor = useRef(null), edge = useRef(0), [retry, refresh] = useState(0);
  const load = useRef(null), scrollToEnd = useRef(false), prefetched = useRef(new Set()), pendingJump = useRef(null);
  const handledJump = useRef(null);
  const [slider, setSlider] = useState(null);
  load.current = buffer.read ? index => buffer.read(index) : index => workbench.readLarge(path, index);
  const prefetch = index => {
    if (index < 0 || index >= count || prefetched.current.has(index)) return;
    prefetched.current.add(index);
    void load.current(index).catch(() => prefetched.current.delete(index));
  };
  const move = (index, fromScroll = false) => {
    if (saving || !Number.isSafeInteger(index) || index < 0 || index >= count || index === active) return;
    clearTimeout(pendingJump.current); setSlider(null);
    scrollToEnd.current = fromScroll && index < active;
    const cached = buffer.cached?.(index);
    if (cached) show({ ...cached, block: index, version });
    buffer.block = index; select(index);
  };
  useEffect(() => () => clearTimeout(pendingJump.current), [path, version, saving]);
  useLayoutEffect(() => {
    if (!jump) return;
    clearTimeout(pendingJump.current);
    select(jump.block);
  }, [jump]);
  useEffect(() => {
    let cancelled = false;
    setSlider(null); report(''); edge.current = 0; prefetched.current.clear();
    load.current(active).then(value => {
      if (!cancelled) show({ ...value, block: active, version });
    }, failure => { if (!cancelled) report(errorText(failure, t)); });
    return () => { cancelled = true; };
  }, [path, buffer.read, version, revision, active, count, jump, retry, t]);
  const ready = content?.block === active && content.version === version;
  function readViewport(element) {
    if (!element.getClientRects().length) return;
    return { block: active, top: Math.max(0, element.scrollTop), left: Math.max(0, element.scrollLeft) };
  }
  useLayoutEffect(() => {
    const element = editor.current;
    if (!ready || !element) return;
    const saved = workbench.readingViewport?.(path, 'large');
    if (scrollToEnd.current) element.scrollTo(0, element.scrollHeight);
    else if (saved?.block === active) element.scrollTo(saved.left, saved.top);
    else element.scrollTo(0, 0);
    scrollToEnd.current = false;
    return workbench.attachReadingViewport?.(path, 'large', () => readViewport(element));
  }, [ready, active, version]);
  useLayoutEffect(() => {
    const element = editor.current;
    if (!ready || !element || !jump || jump.block !== active || handledJump.current === jump) return;
    handledJump.current = jump;
    let position = 0;
    for (let line = 0; line < jump.line; line++) {
      const next = element.value.indexOf('\n', position);
      if (next === -1) break;
      position = next + 1;
    }
    element.focus({ preventScroll: true });
    position += jump.character ?? 0;
    element.setSelectionRange(position, position + (jump.length ?? 0));
    element.scrollTop = jump.line * parseFloat(getComputedStyle(element).lineHeight);
  }, [ready, active, jump]);
  return <section className="sc-wb-large-file">
    <div className="sc-wb-large-controls">
      <Button disabled={active === 0 || saving} onClick={() => move(active - 1)}>{t('largePrevious')}</Button>
      <label>{t('largeBlock')} <input type="number" min="1" max={count} key={active} defaultValue={active + 1} disabled={saving} onKeyDown={event => { if (event.key === 'Enter') move(event.currentTarget.valueAsNumber - 1); }} /></label>
      <span>{message(t, 'largeTotal', { count, size: new Intl.NumberFormat().format(buffer.large.size) })}</span>
      <Button disabled={active + 1 >= count || saving} onClick={() => move(active + 1)}>{t('largeNext')}</Button>
      <Button disabled={!buffer.dirty || saving} onClick={() => void workbench.save().catch(workbench.fail)}>{t('action_save')}</Button>
    </div>
    <input type="range" className="sc-wb-large-range" min="0" max={count - 1} value={slider ?? active} aria-label={t('largePosition')} disabled={saving}
      onChange={event => {
        const index = event.currentTarget.valueAsNumber;
        setSlider(index); clearTimeout(pendingJump.current);
        pendingJump.current = setTimeout(() => { setSlider(null); move(index); }, 100);
      }} />
    {error ? <p role="alert">{error} <Button onClick={() => refresh(value => value + 1)}>{t('retryOperation')}</Button></p> : !ready && <p role="status">{t('loading')}</p>}
    {content?.version === version &&
      <textarea ref={editor} rows={12} wrap="off" spellCheck={false} readOnly={!ready || !buffer.large.writable || saving} aria-label={t('largeContent')}
        value={content.text} onChange={event => {
          const text = restoreBlockLineEndings(content.text, event.target.value);
          try {
            const result = workbench.editLarge(path, version, active, content.text, text);
            show({ ...content, text });
            void Promise.resolve(result).catch(failure => { workbench.fail(failure); refresh(value => value + 1); });
          }
          catch (failure) { workbench.fail(failure); refresh(value => value + 1); }
        }} onKeyDown={event => {
          if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') { event.preventDefault(); event.stopPropagation(); void workbench.save().catch(workbench.fail); }
        }} onScroll={event => {
          if (!ready) return;
          const element = event.currentTarget;
          const viewport = readViewport(element);
          if (viewport) workbench.rememberReadingViewport?.(path, 'large', viewport);
          if (element.scrollTop < 180) prefetch(active - 1);
          if (element.scrollHeight - element.clientHeight - element.scrollTop < 180) prefetch(active + 1);
        }} onWheel={event => {
          if (!ready) return;
          const element = event.currentTarget, direction = Math.sign(event.deltaY);
          if (!direction || event.ctrlKey || event.deltaX) return;
          const distance = direction < 0 ? element.scrollTop : element.scrollHeight - element.clientHeight - element.scrollTop;
          if (distance < 180) prefetch(active + direction);
          if (distance > 1) { edge.current = 0; return; }
          edge.current = Math.sign(edge.current) === direction ? edge.current + event.deltaY : event.deltaY;
          if (Math.abs(edge.current) >= 100) { edge.current = 0; move(active + direction, true); }
        }} />}
  </section>;
}
