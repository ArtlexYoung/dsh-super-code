import React, { useEffect, useRef, useState } from 'react';

export function AreaCapture({ frame, close, Button, t }) {
  const image = useRef(null), preview = useRef(null), origin = useRef(null), dialog = useRef(null);
  const [area, setArea] = useState(null), [ready, setReady] = useState(false), [error, setError] = useState(false);
  useEffect(() => { dialog.current.showModal(); }, []);
  function point(event) {
    const box = image.current.getBoundingClientRect();
    const limit = value => Math.max(0, Math.min(1, value));
    return [limit((event.clientX - box.left) / box.width), limit((event.clientY - box.top) / box.height)];
  }
  function select(event) {
    if (!origin.current) return;
    const [x, y] = point(event), [a, b] = origin.current;
    const selection = { left: Math.min(x, a), top: Math.min(y, b), width: Math.abs(x - a), height: Math.abs(y - b) };
    setArea(selection);
    if (event.type !== 'pointerup') return;
    origin.current = null;
    const { naturalWidth: width, naturalHeight: height } = image.current;
    const x1 = Math.floor(selection.left * width), y1 = Math.floor(selection.top * height);
    const w = Math.ceil(Math.max(x, a) * width) - x1, h = Math.ceil(Math.max(y, b) * height) - y1;
    if (w < 2 || h < 2) return;
    const canvas = preview.current;
    canvas.width = w; canvas.height = h;
    canvas.getContext('2d').drawImage(image.current, x1, y1, w, h, 0, 0, w, h);
    setReady(true);
  }
  async function copy() {
    try {
      const png = new Promise((resolve, reject) => preview.current.toBlob(blob => blob ? resolve(blob) : reject(), 'image/png'));
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]); close();
    } catch { setError(true); }
  }
  return <dialog className="sc-capture" ref={dialog} onCancel={close} aria-label={t('captureArea')}>
    <div><Button onClick={close}>{t('fileCancel')}</Button> {frame.width} × {frame.height}
      {ready && <><Button onClick={() => { setReady(false); setArea(null); }}>{t('captureArea')}</Button>
        <Button onClick={copy}>{t('copyArea')}</Button></>}{error && <small role="alert">{t('captureFailed')}</small>}</div>
    <div hidden={ready} style={{ position: 'relative' }}>
      <img ref={image} draggable={false} alt={t('captureArea')} src={'data:image/jpeg;base64,' + frame.data}
        onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); origin.current = point(event); setArea(null); }}
        onPointerMove={select} onPointerUp={select} onPointerCancel={() => { origin.current = null; setArea(null); }} />
      {area && <i style={Object.fromEntries(Object.entries(area).map(([key, value]) => [key, value * 100 + '%']))} />}
    </div>
    <canvas ref={preview} hidden={!ready} />
  </dialog>;
}
