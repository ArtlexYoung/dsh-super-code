import { z } from 'zod/mini';

const notesSchema = z.lazy(() => z.array(z.strictObject({
  id: z.string().check(z.maxLength(8192)),
  version: z.string().check(z.minLength(1), z.maxLength(256)),
  digest: z.optional(z.string().check(z.regex(/^[0-9a-f]{64}$/))),
  location: z.string().check(z.maxLength(8192)),
  value: z.string().check(z.maxLength(3000)),
})).check(z.maxLength(100)));
const limit = 256 * 1024;

/** Save only comments and locations. Never replace another tab's newer draft. */
export function createReviewStore(key, storage) {
  let previous = null, notes = [], failed = false;
  const listeners = new Set();
  if (key) {
    try {
      previous = storage.getItem(key);
      if (previous && previous.length <= limit) notes = notesSchema.parse(JSON.parse(previous));
      if (previous && previous.length > limit) failed = true;
    } catch { failed = true; }
  }
  return {
    key,
    snapshot: () => notes,
    failed: () => failed,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    update(next) {
      notes = next;
      if (key && !failed) {
        try {
          const value = notes.length ? JSON.stringify(notes) : null;
          if (storage.getItem(key) !== previous || notes.length > 100 || value?.length > limit) failed = true;
          if (!failed) {
            if (value) storage.setItem(key, value);
            else storage.removeItem(key);
            previous = value;
          }
        } catch { failed = true; }
      }
      for (const notify of listeners) notify();
    },
  };
}
