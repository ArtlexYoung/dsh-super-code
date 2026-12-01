import React, { useCallback, useMemo, useRef, useState } from 'react';
import { message } from '../locales.js';
import { Icon } from './Icon.jsx';

export function useWindowLaunch(identity) {
  const scope = useMemo(() => ({ identity }), [identity]);
  const latest = useRef(null), [state, setState] = useState(null);
  const status = state?.scope === scope ? state : null;
  const launch = useCallback(async (open, file, key = file) => {
    if (!open || (latest.current?.scope === scope && latest.current.key === key)) return;
    const request = { scope, open, file, key };
    latest.current = request;
    setState({ ...request, pending: true });
    let result;
    try { result = await open(); }
    catch { result = 'failed'; }
    if (latest.current !== request) return;
    latest.current = null;
    setState(result === 'failed' ? { ...request, pending: false } : null);
  }, [scope]);
  return { launch, status, retry: () => { if (status && !status.pending) void launch(status.open, status.file, status.key); } };
}

export function WindowLaunchButton({ feedback, open, Button, t, className }) {
  if (!open) return null;
  const pending = feedback.status?.pending;
  return <Button className={className} type="button" title={t(pending ? 'windowLaunching' : 'windowOpen')} aria-label={t('windowOpen')}
    aria-busy={pending || undefined} aria-disabled={pending || undefined} onClick={() => { void feedback.launch(open); }}><Icon name="window" /></Button>;
}

export function WindowLaunchNotice({ feedback, Button, t }) {
  const { status, retry } = feedback;
  if (!status) return null;
  const { pending, file } = status;
  const text = file ? message(t, pending ? 'windowLoadingFile' : 'windowLaunchFileFailed', { file }) : t(pending ? 'windowLaunching' : 'windowLaunchFailed');
  return <div className="sc-wb-window-feedback" data-failed={!pending}>
    <span role={pending ? 'status' : 'alert'} className={pending ? 'sc-action-wait' : 'sc-action-result'}><span title={text}>{text}</span></span>
    {!pending && <Button type="button" onClick={retry}>{t('retryOperation')}</Button>}
  </div>;
}
