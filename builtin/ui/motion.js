import { useLayoutEffect, useRef } from './react.js'

/** Keep decorative loops paused until the surface is visible. */
export function useAmbientMotion(region, enabled) {
  useLayoutEffect(() => {
    const surface = region.current
    if (!enabled || !surface) return
    const owner = surface.ownerDocument
    let inViewport = false
    const sync = () => surface.toggleAttribute('data-ambient-motion', inViewport && !owner.hidden)
    const observer = new IntersectionObserver(([entry]) => {
      inViewport = entry.isIntersecting && entry.intersectionRatio > 0
      sync()
    }, { threshold: [0, .001] })
    observer.observe(surface)
    owner.addEventListener('visibilitychange', sync)
    return () => {
      observer.disconnect()
      owner.removeEventListener('visibilitychange', sync)
      surface.removeAttribute('data-ambient-motion')
    }
  }, [region, enabled])
}

/** Move the selected surface without delaying selection or moving the controls. */
export function useSlidingSelection(region, selection, selector = '[aria-pressed=true]', items) {
  const previous = useRef(null)
  useLayoutEffect(() => {
    const node = region.current
    if (!node) return
    const measure = slide => {
      const button = node.querySelector(`:scope > ${selector}`)
      if (!button?.offsetWidth || !button.offsetHeight) {
        node.removeAttribute('data-selection-ready')
        previous.current = null
        return
      }
      const geometry = [button.offsetLeft, button.offsetTop, button.offsetWidth, button.offsetHeight]
      const signature = geometry.join(',')
      if (previous.current?.node === node && previous.current.signature === signature) {
        previous.current.selection = selection
        return
      }
      node.toggleAttribute('data-selection-sliding', slide)
      for (const [index, key] of ['x', 'y', 'width', 'height'].entries()) {
        node.style.setProperty(`--sc-selection-${key}`, `${geometry[index]}px`)
      }
      node.setAttribute('data-selection-ready', '')
      previous.current = { node, selection, signature }
    }
    measure(previous.current?.node === node && previous.current.selection !== selection && !node.ownerDocument.hidden)
    const resize = new ResizeObserver(() => measure(false))
    resize.observe(node)
    for (const button of node.children) resize.observe(button)
    return () => resize.disconnect()
  }, [region, selection, selector, items])
}

/** Animate content identity changes without remounting inputs, editors or drafts. */
export function useContentMotion(identity) {
  const region = useRef(null), startingOpacity = useRef(.72)
  useLayoutEffect(() => {
    const node = region.current
    if (!node || !identity || node.ownerDocument.hidden) return
    const owner = node.ownerDocument
    const reduced = owner.defaultView.matchMedia('(prefers-reduced-motion: reduce)')
    if (reduced.matches) return
    const style = getComputedStyle(node)
    const animation = node.animate([{ opacity: startingOpacity.current }, { opacity: 1 }], {
      duration: parseFloat(style.getPropertyValue('--sc-duration-content')) || 160,
      easing: style.getPropertyValue('--sc-ease').trim() || 'ease-out',
    })
    startingOpacity.current = .72
    const detach = () => {
      reduced.removeEventListener('change', cancel)
      owner.removeEventListener('visibilitychange', visibilityChanged)
    }
    const cancel = () => { animation.cancel(); detach() }
    const visibilityChanged = () => { if (owner.hidden) cancel() }
    reduced.addEventListener('change', cancel)
    owner.addEventListener('visibilitychange', visibilityChanged)
    animation.onfinish = detach
    return () => {
      if (!owner.hidden && ['running', 'paused'].includes(animation.playState)) startingOpacity.current = Number(getComputedStyle(node).opacity)
      cancel()
    }
  }, [identity])
  return region
}
