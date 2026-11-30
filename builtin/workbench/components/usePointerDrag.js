import { useLayoutEffect, useRef } from 'react';

export function usePointerDrag() {
  const active = useRef(null);
  useLayoutEffect(() => () => {
    if (active.current?.frame != null) cancelAnimationFrame(active.current.frame);
    active.current = null;
  }, []);

  function apply(drag) {
    drag.frame = null;
    if (drag.x === drag.appliedX && drag.y === drag.appliedY) return;
    drag.appliedX = drag.x;
    drag.appliedY = drag.y;
    drag.update(drag.x, drag.y);
  }

  function finish(event) {
    const drag = active.current;
    if (drag?.id !== event.pointerId) return;
    active.current = null;
    if (drag.frame !== null) cancelAnimationFrame(drag.frame);
    if (event.type === 'pointerup') {
      drag.x = event.clientX;
      drag.y = event.clientY;
    }
    // Cancel and lost capture do not reliably carry the last pointer coordinates.
    apply(drag);
    if (drag.target.hasPointerCapture(drag.id)) drag.target.releasePointerCapture(drag.id);
    drag.done?.();
  }

  return {
    start(event, update, done) {
      const previous = active.current;
      if (previous?.target.isConnected) return false;
      if (previous?.frame != null) cancelAnimationFrame(previous.frame);
      const { currentTarget: target, pointerId: id, clientX: x, clientY: y } = event;
      target.setPointerCapture(id);
      active.current = { target, id, x, y, appliedX: x, appliedY: y, frame: null, update, done };
      return true;
    },
    events: {
      onPointerMove(event) {
        const drag = active.current;
        if (drag?.id !== event.pointerId) return;
        drag.x = event.clientX;
        drag.y = event.clientY;
        if (drag.frame !== null) return;
        drag.frame = requestAnimationFrame(() => {
          if (active.current !== drag) return;
          if (!drag.target.isConnected) { active.current = null; return; }
          apply(drag);
        });
      },
      onPointerUp: finish,
      onPointerCancel: finish,
      onLostPointerCapture: finish,
    },
  };
}
