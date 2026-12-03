import React, { useState } from 'react';
import { fileFormatChoices } from '../editing/file-format.js';
import { errorText } from '../locales.js';

export function FileFormatStatus({ workbench, snapshot, t }) {
  const format = snapshot.fileFormat;
  if (!format || snapshot.largeFile || snapshot.editorKind !== 'file') return null;
  return <div className="sc-wb-file-format-status">{Object.entries(fileFormatChoices).map(([kind, options]) =>
    <select key={kind} aria-label={t(`fileFormat_${kind}`)} title={t(`fileFormat_${kind}`)} value={format[kind]}
      disabled={snapshot.savingPath === snapshot.file || snapshot.formattingProperties || !workbench.formatFileProperties}
      onChange={event => { void workbench.formatFileProperties(snapshot.file, { kind, value: event.target.value }).catch(workbench.fail); }}>
      {format[kind] === 'mixed' && <option value="mixed" disabled>{t('formatMixed')}</option>}
      {options.map(([value, label]) => <option key={value} value={value}>{kind === 'indent' ? t(label) : label}</option>)}
    </select>)}</div>;
}

export function DirectoryFormat({ dialog, workbench, Button, t }) {
  const [kind, setKind] = useState('eol'), [value, setValue] = useState('lf'), [busy, setBusy] = useState(false), [error, setError] = useState('');
  return <form className="sc-wb-directory-format" onSubmit={event => {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    void workbench.formatFileProperties(dialog.path, { kind, value }, true, dialog.id).catch(error => {
      if (workbench.snapshot().panel?.id === dialog.id) setError(errorText(error, t));
    }).finally(() => {
      if (workbench.snapshot().panel?.id === dialog.id) setBusy(false);
    });
  }}>
    <label>{t('fileFormatAttribute')} <select aria-label={t('fileFormatAttribute')} disabled={busy} value={kind} onChange={event => { setKind(event.target.value); setValue(fileFormatChoices[event.target.value][0][0]); }}>
      {Object.keys(fileFormatChoices).map(key => <option key={key} value={key}>{t(`fileFormat_${key}`)}</option>)}
    </select></label>
    <label>{t('fileFormatTarget')} <select aria-label={t('fileFormatTarget')} disabled={busy} value={value} onChange={event => setValue(event.target.value)}>{fileFormatChoices[kind].map(([key, label]) => <option key={key} value={key}>{kind === 'indent' ? t(label) : label}</option>)}</select></label>
    <p>{t('directoryFormatHint')}</p>
    {error && <p role="alert">{error}</p>}
    <footer><Button type="button" disabled={busy} onClick={() => workbench.panel(null)}>{t('fileCancel')}</Button><Button type="submit" disabled={busy} className="sc-wb-primary">{t(busy ? 'working' : 'fileConfirm')}</Button></footer>
  </form>;
}
