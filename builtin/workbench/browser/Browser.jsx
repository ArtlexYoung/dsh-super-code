import React, { useEffect, useRef, useState } from 'react';
import { Icon } from '../components/Icon.jsx';
import { errorText, message } from '../locales.js';
import { BrowserNote } from './Notes.jsx';
import { AreaCapture } from './AreaCapture.jsx';
import { BrowserScreen } from './Screen.jsx';

export function BrowserPanel({ api, Button, t, revealConversation = () => {}, active = true, resizing = true }) {
  const [availability, setAvailability] = useState(null), [enabled, setEnabled] = useState(() => api.enabled), [phase, setPhase] = useState('off');
  const [error, setError] = useState(''), [frame, setFrame] = useState(null), [address, setAddress] = useState('');
  const [capture, setCapture] = useState(null);
  const [picking, setPicking] = useState(false), [selection, setSelection] = useState(null);
  const [availabilityError, setAvailabilityError] = useState(''), [availabilityAttempt, retryAvailability] = useState(0);
  const selectionVersion = useRef(0);
  function clearSelection() { setCapture(null); selectionVersion.current++; setSelection(null); setPicking(false); }
  const [visible, setVisible] = useState(!document.hidden), [notes, setNotes] = useState(0);
  const [connectionError, setConnectionError] = useState(''), [connectionAttempt, retryConnection] = useState(0);
  function changeEnabled(value) { api.enabled = value; setEnabled(value); setConnectionError(''); setError(''); }
  const navigationOwner = useRef(null), [navigation, setNavigation] = useState(null);
  const [focusEpoch, setFocusEpoch] = useState(0);
  const activate = () => { void Promise.resolve(lifetime.current?.connection?.activate()).catch(() => {}); setFocusEpoch(value => value + 1); };
  useEffect(() => { window.addEventListener('focus', activate); return () => window.removeEventListener('focus', activate); }, []);
  useEffect(() => { if (phase === 'live' && active && resizing) activate(); }, [phase, active, resizing]);
  const lastUrl = useRef(''), lifetime = useRef(null), host = useRef(null), intersecting = useRef(true);
  useEffect(() => {
    const abort = new AbortController();
    setAvailability(null); setAvailabilityError('');
    void api.availability(abort.signal).then(value => {
      if (abort.signal.aborted) return;
      setAvailability(value);
      if (value.available && api.enabled) setEnabled(true);
    }).catch(error => { if (!abort.signal.aborted) setAvailabilityError(errorText(error, t)); });
    return () => abort.abort();
  }, [api, t, availabilityAttempt]);
  useEffect(() => {
    const update = () => setVisible(!document.hidden && intersecting.current);
    document.addEventListener('visibilitychange', update);
    const observer = new IntersectionObserver(entries => { intersecting.current = entries[0].isIntersecting; update(); });
    observer.observe(host.current);
    return () => { observer.disconnect(); document.removeEventListener('visibilitychange', update); };
  }, []);
  useEffect(() => {
    if (!enabled || !availability?.available || !visible || !active) return;
    const abort = new AbortController();
    const owner = { abort, connection: null, commands: Promise.resolve() };
    lifetime.current = owner;
    lastUrl.current = ''; clearSelection();
    setPhase('connecting'); setConnectionError(''); setError(''); setFrame(null);
    void (async () => {
      try {
        const connection = await api.connect(abort.signal);
        if (abort.signal.aborted) { await connection.close(); return; }
        owner.connection = connection;
        setPhase('live');
        for await (const event of connection.frames(abort.signal)) {
          if (abort.signal.aborted) return;
          if (event.kind === 'closed') throw new Error(event.error);
          setFrame(event);
          if (lastUrl.current !== event.url) { lastUrl.current = event.url; setAddress(event.url === 'about:blank' ? '' : event.url); clearSelection(); }
        }
        if (!abort.signal.aborted) throw new Error('WORKBENCH_BROWSER_CLOSED');
      } catch (failure) {
        if (abort.signal.aborted) return;
        abort.abort(); clearSelection(); setFrame(null); setError('');
        void owner.connection?.close().catch(() => {});
        setConnectionError(errorText(failure, t)); setPhase('failed');
      }
    })();
    return () => { abort.abort(); lifetime.current = null; selectionVersion.current++; setPhase('off'); void owner.connection?.close().catch(() => {}); };
  }, [api, enabled, availability?.available, visible, active, t, connectionAttempt]);
  async function command(action) {
    if (!lifetime.current || phase !== 'live') return;
    const owner = lifetime.current;
    const work = owner.commands.then(() => { owner.abort.signal.throwIfAborted(); return owner.connection?.command(action, owner.abort.signal); });
    owner.commands = work.catch(() => {});
    try { if (action.action !== 'resize') setError(''); return await work; }
    catch (error) { if (!owner.abort.signal.aborted) setError(errorText(error, t)); }
  }
  async function navigate(action) {
    const owner = lifetime.current;
    if (!owner || navigationOwner.current === owner) return;
    navigationOwner.current = owner; setNavigation(owner); clearSelection();
    try { await command(action); }
    finally {
      if (navigationOwner.current === owner) { navigationOwner.current = null; setNavigation(null); }
    }
  }
  const select = async point => {
    const version = ++selectionVersion.current;
    const result = await command({ action: 'select', ...point });
    if (selectionVersion.current !== version || !result?.element || result.element.url !== lastUrl.current) return;
    setSelection({ version, element: result.element }); setPicking(false);
  };
  const togglePicking = () => {
    clearSelection(); setPicking(!picking);
  };
  const closeNote = () => setSelection(current => current === selection ? null : current);
  const addNote = () => {
    setNotes(value => value + 1); closeNote(); revealConversation();
  };
  const element = selection?.element;
  const live = phase === 'live';
  const navigating = live && navigation !== null && navigation === lifetime.current;
  return <section ref={host} className="sc-wb-browser" aria-label={t('browserTitle')}>
    <BrowserHeading phase={phase} navigating={navigating} enabled={enabled} paused={!visible || !active} availability={availability} change={changeEnabled} t={t} />
    {capture && live && active && capture.url === frame?.url && <AreaCapture frame={capture} close={() => setCapture(null)} Button={Button} t={t} />}
    <BrowserNavigation capture={() => { clearSelection(); setCapture(frame); }} address={address} change={setAddress} live={live} navigating={navigating} frame={frame} picking={picking} pick={togglePicking} command={navigate} Button={Button} t={t} />
    {connectionError && <div className="sc-browser-error"><span role="alert">{connectionError}</span>{' '}
      <Button onClick={() => retryConnection(value => value + 1)}>{t('browserReconnect')}</Button></div>}
    {error && <p className="sc-browser-error" role="alert">{error}</p>}
    {availabilityError ? <div className="sc-browser-error"><span role="alert">{availabilityError}</span>{' '}
      <Button onClick={() => retryAvailability(value => value + 1)}>{t('retryOperation')}</Button></div> :
      <BrowserAvailability availability={availability} enabled={enabled} enable={() => changeEnabled(true)} Button={Button} t={t} />}
    {enabled && !connectionError && <BrowserScreen frame={frame} live={live} resizing={resizing && active} focusEpoch={focusEpoch} picking={picking} element={element} command={command} select={select} t={t} />}
    {element && <BrowserNote key={selection.version} api={api} element={element} close={closeNote} added={addNote} Button={Button} t={t} />}
    <BrowserFooter picking={picking} notes={notes} t={t} />
  </section>;
}


function BrowserHeading({ phase, navigating, enabled, paused, availability, change, t }) {
  return <header className="sc-browser-heading"><span><Icon name="browser" /><strong>{t('browserTitle')}</strong></span>
    <span className={`sc-browser-status${navigating ? ' sc-action-wait' : ''}`} data-live={phase === 'live' && !navigating} role="status">{t(navigating ? 'browserNavigating' : paused && enabled ? 'browserPaused' : `browserPhase_${phase}`)}</span>
    <label className="sc-browser-enable"><input type="checkbox" aria-label={t('browserEnable')} checked={enabled} disabled={!availability?.available}
      onChange={event => change(event.target.checked)} />{t('browserEnable')}</label>
  </header>;
}

function BrowserAvailability({ availability, enabled, enable, Button, t }) {
  if (!availability?.available) return <div className="sc-browser-unavailable" role="status"><Icon name="browser" /><strong>{t('browserReadyTitle')}</strong>
    <p>{availability ? message(t, `browserUnavailable_${availability.reason}`, { version: availability.minimumVersion, current: availability.version || t('browserUnknownVersion') }) : t('browserChecking')}</p>
    {availability?.reason === 'provider' && <code>@deepseek-ai/dsh-browser-use<br />@deepseek-ai/dsh-experimental-browser-use-playwright-mcp</code>}</div>;
  if (enabled) return null;
  return <div className="sc-browser-unavailable"><Icon name="browser" /><strong>{t('browserReadyTitle')}</strong><p>{t('browserReadyHint')}</p>
    <Button onClick={enable}>{t('browserEnable')}</Button></div>;
}

function BrowserNavigation({ capture, address, change, live, navigating, frame, picking, pick, command, Button, t }) {
  return <form className="sc-browser-navigation" aria-busy={navigating} onSubmit={event => { event.preventDefault(); const value = address.trim(); if (value) void command({ action: 'navigate', url: /^https?:\/\//i.test(value) ? value : `https://${value}` }); }}>
      <Button type="button" aria-label={t('back')} title={t('back')} disabled={!live || navigating} onClick={() => void command({ action: 'back' })}><Icon name="back" /></Button>
      <Button type="button" aria-label={t('forward')} title={t('forward')} disabled={!live || navigating} onClick={() => void command({ action: 'forward' })}><Icon name="forward" /></Button>
      <Button type="button" aria-label={t('browserReload')} title={t('browserReload')} disabled={!live || navigating} onClick={() => void command({ action: 'reload' })}><Icon name="refresh" /></Button>
      <input type="text" aria-label={t('browserAddress')} placeholder={t('browserAddressPlaceholder')} value={address} disabled={!live} onChange={event => change(event.target.value)} />
      <Button type="submit" disabled={!live || navigating || !address.trim()}>{t('browserGo')}</Button>
      <Button type="button" disabled={!live || !frame || navigating} aria-label={t('captureArea')} title={t('captureArea')} onClick={capture}><Icon name="capture" /></Button>
      <Button type="button" aria-pressed={picking} disabled={!live || !frame} onClick={pick}><Icon name="definition" />{t('browserPick')}</Button>
    </form>;
}

function BrowserFooter({ picking, notes, t }) {
  return <footer><span>{picking ? t('browserPickHint') : t('browserSharedHint')}</span>{notes > 0 && <span>{message(t, 'browserNotesAdded', { count: notes })}</span>}</footer>;
}
