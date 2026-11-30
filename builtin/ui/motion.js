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
