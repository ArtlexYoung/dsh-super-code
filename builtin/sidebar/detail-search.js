import React, { useLayoutEffect, useMemo, useRef, useState } from '../ui/react.js'
import { ActionButton, Glyph } from '../ui/controls.js'
import { text } from '../ui/locale.js'

// One hit per record. Keep the excerpt separate from Markdown and collapsed tool bodies.
function findRecords(items, query) {
  if (!query) return []
  const pattern = new RegExp(query.replace(/[.*+?^$()|[\]\\]/g, '\\$&'), 'iu')
  const matches = []
  for (const item of items) {
    for (const value of [item.text, item.label]) {
      const hit = value && pattern.exec(value)
      if (!hit) continue
      const start = hit.index, end = start + hit[0].length
      matches.push({ seq: item.seq, before: (start > 48 ? '…' : '') + value.slice(Math.max(0, start - 48), start),
        match: hit[0], after: value.slice(end, end + 48) + (value.length > end + 48 ? '…' : '') })
      break
    }
  }
  return matches
}

export function useDetailSearch(items, log, saved, t) {
  const [query, setQuery] = useState(null), [selected, select] = useState()
  const origin = useRef(null), input = useRef(null)
  const matches = useMemo(() => findRecords(items, query?.trim()), [items, query])
  const index = Math.max(0, matches.findIndex(item => item.seq === selected))
  const hit = matches[index]
  const open = query !== null
  function show() {
    if (open) { input.current?.select(); return }
    origin.current = { top: log.current.scrollTop, following: saved.following, first: items[0]?.seq }
    setQuery('')
  }
  function close() {
    select(undefined)
    setQuery(null)
    log.current.focus({ preventScroll: true })
  }
  function move(offset) {
    if (matches.length) select(matches[(index + offset + matches.length) % matches.length].seq)
  }
  useLayoutEffect(() => {
    const element = log.current
    if (!element) return
    if (!open && origin.current) {
      const { first, top, following } = origin.current
      origin.current = null
      if (first !== items[0]?.seq) return
      saved.following = following
      saved.top = element.scrollTop = following ? element.scrollHeight : top
      return
    }
    if (!hit) return
    const target = element.querySelector('.sc-detail-match')
    if (target) element.scrollTop += target.getBoundingClientRect().top - element.getBoundingClientRect().top - 16
  }, [open, hit?.seq, query, saved, log, items[0]?.seq])
  function onKeyDown(event) {
    if (event.nativeEvent.isComposing || event.defaultPrevented) return
    const find = (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f'
    const advance = event.target === input.current && event.key === 'Enter'
    if (!find && !(open && (event.key === 'Escape' || advance))) return
    event.preventDefault()
    event.stopPropagation()
    if (find) return show()
    if (advance) return move(event.shiftKey ? -1 : 1)
    close()
  }
  const button = (key, action, icon, disabled = false) => React.createElement(ActionButton, {
    type: 'button', className: 'dsh-super-code-icon-button', title: text(t, key), 'aria-label': text(t, key), disabled, onClick: action,
  }, icon)
  const label = text(t, 'detail.find')
  return { onKeyDown, hit,
    trigger: button('detail.find', show, React.createElement(Glyph, { type: 'search' })),
    bar: open && React.createElement('div', { className: 'sc-detail-search', role: 'search', 'aria-label': label },
      React.createElement('input', { ref: input, type: 'search', autoFocus: true, placeholder: label, 'aria-label': label, value: query,
        maxLength: 256, onChange: event => { select(undefined); setQuery(event.target.value) } }),
      React.createElement('span', { role: 'status' }, query.trim() && (hit ? index + 1 : 0) + ' / ' + matches.length),
      button('detail.findPrevious', () => move(-1), '↑', !hit),
      button('detail.findNext', () => move(1), '↓', !hit),
      button('detail.findClose', close, '×'),
      React.createElement('small', null, text(t, 'detail.findScope'))),
  }
}
