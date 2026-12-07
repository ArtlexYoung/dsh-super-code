import React, { useEffect, useRef, useState } from 'react';

export function BrowserScreen({ frame, live, resizing, focusEpoch, picking, element, command, select, t }) {
  const canvas = useRef(null), container = useRef(null), input = useRef(null), current = useRef(frame), composing = useRef(false), resize = useRef(''), resizeTimer = useRef(null), dispatch = useRef(command);
  dispatch.current = command;
  const [size, setSize] = useState({ width: 0, height: 0 }), [viewport, setViewport] = useState(null), [painted, setPainted] = useState(null);
  const ready = frameIsReady({ frame, painted, live, resizing, viewport });
  const inputFrame = useRef(null);
  inputFrame.current = ready ? painted : null;
  current.current = frame;
  useEffect(() => {
    const measure = () => {
      const box = { width: container.current.clientWidth, height: container.current.clientHeight }, aspect = frame ? frame.width / frame.height : 16 / 9;
      const width = Math.min(box.width, box.height * aspect); setSize({ width, height: width / aspect });
      const viewport = { width: Math.max(320, Math.min(2560, Math.floor(box.width))), height: Math.max(240, Math.min(1600, Math.floor(box.height))) };
      setViewport(viewport);
      const key = JSON.stringify([viewport, focusEpoch]);
      if (live && resizing && box.width && box.height && resize.current !== key) {
        clearTimeout(resizeTimer.current);
        resizeTimer.current = setTimeout(() => { resize.current = key; void dispatch.current({ action: 'resize', ...viewport }); }, 100);
      }
    };
    const observer = new ResizeObserver(measure); observer.observe(container.current); measure();
    return () => { observer.disconnect(); clearTimeout(resizeTimer.current); };
  }, [frame?.width, frame?.height, live, resizing, focusEpoch]);
  useEffect(() => {
    if (!frame) { setPainted(null); return; }
    let active = true;
    const image = new Image(); image.onload = () => {
      if (!active || current.current !== frame || !canvas.current) return;
      canvas.current.width = image.naturalWidth; canvas.current.height = image.naturalHeight;
      canvas.current.getContext('2d').drawImage(image, 0, 0); setPainted(frame);
    };
    image.src = `data:image/jpeg;base64,${frame.data}`;
    return () => { active = false; image.onload = null; };
  }, [frame]);
  const point = event => {
    const frame = painted, box = canvas.current.getBoundingClientRect();
    return { x: Math.max(0, Math.min(frame.width - 1, (event.clientX - box.left) * frame.width / box.width)),
      y: Math.max(0, Math.min(frame.height - 1, (event.clientY - box.top) * frame.height / box.height)), viewport: { width: frame.width, height: frame.height } };
  };
  useEffect(() => {
    const node = container.current;
    let pending, sending = false, timer;
    const flush = async () => {
      if (sending || !pending) return;
      const action = pending; pending = null; sending = true;
      try { await dispatch.current(action); }
      finally { sending = false; if (pending) timer = setTimeout(flush, 40); }
    };
    const wheel = event => {
      const frame = inputFrame.current;
      if (!frame || picking) return;
      event.preventDefault(); const box = canvas.current.getBoundingClientRect();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? frame.height : 1;
      pending = { action: 'scroll', viewport: { width: frame.width, height: frame.height }, x: Math.max(0, Math.min(frame.width - 1, (event.clientX - box.left) * frame.width / box.width)),
        y: Math.max(0, Math.min(frame.height - 1, (event.clientY - box.top) * frame.height / box.height)),
        deltaX: Math.max(-10000, Math.min(10000, (pending?.deltaX || 0) + event.deltaX * unit)), deltaY: Math.max(-10000, Math.min(10000, (pending?.deltaY || 0) + event.deltaY * unit)) };
      if (!sending) { clearTimeout(timer); timer = setTimeout(flush, 40); }
    };
    node.addEventListener('wheel', wheel, { passive: false });
    return () => { pending = null; clearTimeout(timer); node.removeEventListener('wheel', wheel); };
  }, [live, picking]);

  const insert = event => {
    if (composing.current || !event.target.value) return;
    void command({ action: 'text', text: event.target.value }); event.target.value = '';
  };
  return <div ref={container} className="sc-browser-viewport" data-picking={picking} data-ready={!!ready}>
    {!frame && <p role="status">{t('browserWaiting')}</p>}
    <div className="sc-browser-screen" hidden={!frame} style={size} onClick={event => {
      if (!ready) return;
      if (picking) { void select(point(event)); return; }
      input.current.focus({ preventScroll: true }); void command({ action: 'click', ...point(event), button: 'left' });
    }}>
      <canvas ref={canvas} aria-label={t('browserViewport')} role="img" data-viewport-width={painted?.width} data-viewport-height={painted?.height} />
      {element && frame && <div className="sc-browser-highlight" style={{ left: `${element.rect.x / frame.width * 100}%`, top: `${element.rect.y / frame.height * 100}%`, width: `${element.rect.width / frame.width * 100}%`, height: `${element.rect.height / frame.height * 100}%` }} />}
      {/* Keyboard input has no frame coordinates; disabling it during paint blurs focus and interrupts IME. */}
      <textarea ref={input} className="sc-browser-keyboard" aria-label={t('browserKeyboard')} disabled={!live || !frame || picking} autoCapitalize="off" autoComplete="off" spellCheck={false}
        onChange={insert} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={event => { composing.current = false; insert(event); }}
        onKeyDown={event => {
          event.stopPropagation();
          if (event.nativeEvent.isComposing || composing.current) return;
          const key = browserKey(event);
          if (!key) return;
          event.preventDefault(); void command({ action: 'key', key });
        }} />
    </div>
  </div>;
}

function browserKey(event) {
  const special = ['Enter', 'Tab', 'Escape', 'Backspace', 'Delete', 'Home', 'End', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
  const modifiers = [['Control', event.ctrlKey], ['Meta', event.metaKey], ['Alt', event.altKey], ['Shift', event.shiftKey]];
  if (modifiers.some(([name]) => name === event.key)) return null;
  if (!special.includes(event.key) && !modifiers.slice(0, 3).some(([, pressed]) => pressed)) return null;
  return [...modifiers.filter(([, pressed]) => pressed).map(([name]) => name), event.key === ' ' ? 'Space' : event.key].join('+');
}

function frameIsReady({ frame, painted, live, resizing, viewport }) {
  // 新画面仍在解码时，鼠标应继续作用于正在显示的同一网页和视口。
  return Boolean(live && frame && painted && painted.url === frame.url && painted.width === frame.width && painted.height === frame.height
    && (!resizing || viewport && painted.width === viewport.width && painted.height === viewport.height));
}
