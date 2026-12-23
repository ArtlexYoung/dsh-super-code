export const draftLocked = input => input.phase !== 'plain' || input.attachmentIds?.length > 0 || input.occurrences?.length > 0

export function quotedDraft(draft, source, id, title, { text, seq }) {
  return appendQuote(draft, source + title + ' [' + id + ' #' + seq + ']', text)
}

export function appendQuote(draft, title, text) {
  if (text.length > 12000) return
  const citation = title + '\n' + text.replace(/^/gm, '> ')
  return draft + (draft ? '\n\n' : '') + citation + '\n\n'
}

export function selectedQuoteText(content, original) {
  const selection = content.ownerDocument.getSelection()
  if (!selection?.rangeCount || selection.isCollapsed) return original
  const range = selection.getRangeAt(0)
  if (!range.intersectsNode(content)) return original
  // Clip a copy so quoting never changes the user's selection or includes another message.
  const clipped = range.cloneRange()
  if (!content.contains(range.startContainer)) clipped.setStart(content, 0)
  if (!content.contains(range.endContainer)) clipped.setEnd(content, content.childNodes.length)
  const controls = 'button,[role="button"],[aria-hidden="true"]'
  if (clipped.commonAncestorContainer.parentElement?.closest(controls)) return
  if (content.contains(range.startContainer) && content.contains(range.endContainer)
    && !content.querySelector(controls)) return selection.toString().trim() ? selection.toString() : undefined
  const fragment = clipped.cloneContents()
  for (const node of fragment.querySelectorAll(controls)) node.remove()
  for (const node of fragment.querySelectorAll('br,p,pre,li,tr,div,h1,h2,h3,h4,h5,h6')) node.after('\n')
  const value = fragment.textContent.replace(/\n+$/, '')
  if (value.trim()) return value
}
