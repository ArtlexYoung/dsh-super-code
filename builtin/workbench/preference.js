import { defaults, readPreferences } from './editor/preferences.js';
import { hasTheme, workbenchTheme } from './editor/themes.js';

const KEY = 'dsh-super-code-workbench-enabled';
const OPEN_FILES_KEY = 'dsh-super-code-workbench-open-files';
const LEGACY_READING_KEY = 'dsh-super-code-reading-enabled';
const EDITOR_KEY = 'dsh-super-code-workbench';

function readStoredPreferences(saved) {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved) || typeof saved.theme !== 'string' || !saved.theme) return readPreferences(saved);
  if (hasTheme(saved.theme)) return readPreferences({ ...saved, palette: saved.theme });
  return readPreferences({ ...saved, unavailablePalette: saved.theme });
}

function storedTheme({ palette: selected, unavailablePalette }) {
  // Older builds validate palette against just idea and vscode and ignore extra fields.
  const palette = workbenchTheme(selected).basePalette;
  return { palette, theme: unavailablePalette || (selected === palette ? undefined : selected) };
}

/** 全部会话和两个设置入口共用；保存失败不发布尚未持久化的值。 */
export function createEditorPreference(storage) {
  const listeners = new Set();
  let state = { preferences: defaults(), invalid: false };
  const update = next => {
    if (JSON.stringify(next) === JSON.stringify(state)) return;
    state = next; for (const listener of listeners) listener();
  };
  function refresh(event = { key: EDITOR_KEY }) {
    if (event.key !== null && event.key !== EDITOR_KEY) return;
    let saved, preferences;
    try {
      const text = storage.getItem(EDITOR_KEY);
      saved = text ? JSON.parse(text) : undefined;
      preferences = text ? readStoredPreferences(saved) : defaults();
    } catch { update({ ...state, invalid: true }); return; }
    if (typeof saved?.palette === 'string' && saved.palette !== 'idea' && saved.palette !== 'vscode') {
      // Migrate an existing selection at startup so downgrades work even without an explicit save.
      try { storage.setItem(EDITOR_KEY, JSON.stringify({ ...saved, ...storedTheme(preferences) })); }
      catch { /* Read-only storage can still use the resolved settings. */ }
    }
    update({ preferences, invalid: false });
  }
  refresh();
  return {
    snapshot: () => state,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    save(value) {
      const preferences = readPreferences(value);
      const { unavailablePalette, ...settings } = preferences;
      try { storage.setItem(EDITOR_KEY, JSON.stringify({ ...settings, ...storedTheme(preferences) })); }
      catch (cause) { throw new Error('WORKBENCH_SETTINGS_WRITE', { cause }); }
      update({ preferences, invalid: false });
    },
    refresh,
  };
}

/** 纯界面模块的开关保存在当前客户端，不改变项目、预设或模型。 */
export function createWorkbenchPreference(storage) {
  const listeners = new Set();
  const read = () => ({
    enabled: storage.getItem(KEY) !== 'false' || storage.getItem(LEGACY_READING_KEY) === 'true',
    openFiles: storage.getItem(OPEN_FILES_KEY) !== 'false',
  });
  let state = read();
  const update = value => { if (value.enabled === state.enabled && value.openFiles === state.openFiles) return; state = value; for (const listener of listeners) listener(); };
  return {
    snapshot: () => state,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    save(patch) {
      if (patch.enabled !== undefined) {
        storage.setItem(KEY, String(patch.enabled));
        if (storage.getItem(LEGACY_READING_KEY) === 'true') storage.setItem(LEGACY_READING_KEY, 'false');
      }
      if (patch.openFiles !== undefined) storage.setItem(OPEN_FILES_KEY, String(patch.openFiles));
      update(read());
    },
    refresh(event) { if ([KEY, OPEN_FILES_KEY, LEGACY_READING_KEY, null].includes(event.key)) update(read()); },
  };
}
