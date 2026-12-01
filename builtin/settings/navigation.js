import { useLayoutEffect, useRef, useState } from '../ui/react.js'
import { useSlidingSelection } from '../ui/motion.js'

/** Keep one continuous settings document and activate only nearby sections. */
export function useSettingsNavigation(sections) {
  const [current, setCurrent] = useState(sections[0])
  const [visible, setVisible] = useState([sections[0]])
  const body = useRef(null), navigation = useRef(null), destination = useRef(null)
  const signature = sections.join(',')
  useSlidingSelection(navigation, current, '[aria-current=location]')
  // Fit the host's scrollport so its outer settings page never scrolls the navigation away.
  useLayoutEffect(() => {
    const container = body.current?.parentElement
    if (!container) return
    let viewport = container.parentElement
    while (viewport && !/(auto|scroll)/.test(getComputedStyle(viewport).overflowY)) viewport = viewport.parentElement
    if (!viewport) return
    const fit = () => {
      const top = container.getBoundingClientRect().top - viewport.getBoundingClientRect().top + viewport.scrollTop
      const height = viewport.clientHeight - top - parseFloat(getComputedStyle(viewport).paddingBottom)
      container.style.setProperty('--sc-settings-height', `${Math.max(0, height)}px`)
    }
    const resize = new ResizeObserver(fit)
    resize.observe(viewport)
    fit()
    return () => { resize.disconnect(); container.style.removeProperty('--sc-settings-height') }
  }, [])
  useLayoutEffect(() => {
    const root = body.current
    if (!root) return
    const panels = [...root.children]
    let frame = 0
    const update = () => {
      frame = 0
      const target = destination.current
      if (target) {
        const panel = panels.find(panel => panel.dataset.section === target.section)
        const top = Math.max(0, panel.offsetTop - 16)
        if (top !== target.top) {
          destination.current = { ...target, top }
          root.scrollTo({ top })
        }
        if (Math.abs(root.scrollTop - top) <= 1) {
          setCurrent(target.section)
          return
        }
        destination.current = null
      }
      let selected = panels[0]
      for (const panel of panels) {
        if (panel.offsetTop > root.scrollTop + 24) break
        selected = panel
      }
      setCurrent(selected.dataset.section)
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update) }
    const observer = new IntersectionObserver(entries => {
      setVisible(previous => {
        const next = new Set(previous)
        for (const entry of entries) {
          const key = entry.target.dataset.section
          if (entry.isIntersecting) next.add(key)
          else next.delete(key)
        }
        const values = sections.filter(key => next.has(key))
        return values.join(',') === previous.join(',') ? previous : values
      })
      schedule()
    }, { root, rootMargin: '200px 0px' })
    const resize = new ResizeObserver(schedule)
    for (const panel of panels) { observer.observe(panel); resize.observe(panel) }
    const release = () => { destination.current = null }
    const keydown = event => { if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) release() }
    root.addEventListener('scroll', schedule, { passive: true })
    root.addEventListener('wheel', release, { passive: true })
    root.addEventListener('pointerdown', release)
    root.addEventListener('touchstart', release, { passive: true })
    root.addEventListener('keydown', keydown)
    schedule()
    return () => {
      root.removeEventListener('scroll', schedule)
      root.removeEventListener('wheel', release)
      root.removeEventListener('pointerdown', release)
      root.removeEventListener('touchstart', release)
      root.removeEventListener('keydown', keydown)
      observer.disconnect(); resize.disconnect()
      if (frame) cancelAnimationFrame(frame)
    }
  }, [signature])
  useLayoutEffect(() => {
    const root = navigation.current
    const wheel = event => {
      if (event.ctrlKey || event.deltaX || !event.deltaY || root.scrollWidth <= root.clientWidth) return
      const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? root.clientWidth : 1
      const before = root.scrollLeft
      root.scrollLeft += event.deltaY * scale
      if (root.scrollLeft !== before) event.preventDefault()
    }
    root.addEventListener('wheel', wheel, { passive: false })
    return () => root.removeEventListener('wheel', wheel)
  }, [])
  useLayoutEffect(() => {
    const root = navigation.current, button = root?.querySelector('[aria-current=location]')
    if (!button) return
    if (button.offsetLeft < root.scrollLeft) root.scrollLeft = button.offsetLeft
    else if (button.offsetLeft + button.offsetWidth > root.scrollLeft + root.clientWidth) root.scrollLeft = button.offsetLeft + button.offsetWidth - root.clientWidth
  }, [current])
  const select = value => {
    setCurrent(value)
    const panel = body.current?.querySelector(`#super-code-panel-${value}`)
    if (!panel) return
    const top = Math.max(0, panel.offsetTop - 16)
    destination.current = { section: value, top }
    body.current.scrollTo({ top })
  }
  return { current, visible, body, navigation, select }
}
