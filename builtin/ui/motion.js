import { useLayoutEffect, useRef } from './react.js'

/** Animate content identity changes without remounting inputs, editors or drafts. */
export function useContentMotion(identity) {
  const region = useRef(null), startingOpacity = useRef(.72)
  useLayoutEffect(() => {
    const node = region.current
    if (!node || !identity) return
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    if (reduced.matches) return
    const style = getComputedStyle(node)
    const animation = node.animate([{ opacity: startingOpacity.current }, { opacity: 1 }], {
      duration: parseFloat(style.getPropertyValue('--sc-duration-content')) || 160,
      easing: style.getPropertyValue('--sc-ease').trim() || 'ease-out',
    })
    startingOpacity.current = .72
    const cancel = () => animation.cancel()
    reduced.addEventListener('change', cancel)
    return () => {
      if (['running', 'paused'].includes(animation.playState)) startingOpacity.current = Number(getComputedStyle(node).opacity)
      cancel(); reduced.removeEventListener('change', cancel)
    }
  }, [identity])
  return region
}
