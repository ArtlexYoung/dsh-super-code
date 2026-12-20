export const draftLocked = input => input.phase !== 'plain' || input.attachmentIds?.length > 0 || input.occurrences?.length > 0

export function quotedDraft(draft, source, id, title, { text, seq }) {
  if (text.length > 12000) return
  const citation = source + title + ' [' + id + ' #' + seq + ']\n' + text.replace(/^/gm, '> ')
  return draft + (draft ? '\n\n' : '') + citation + '\n\n'
}
