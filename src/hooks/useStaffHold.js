import { useCallback, useEffect, useMemo, useRef } from 'react';

export const STAFF_HOLD_MS = 5000;
export const STAFF_HOLD_MOVE_PX = 24;

// Whether a pointer is down now and when the last one was lifted, so the code box
// can ignore the tap a finger sends when it lets go of the name.
export const staffPointer = { down: false, downAt: 0, lastUpAt: 0 };
if (typeof document !== 'undefined') {
  const lifted = () => { staffPointer.down = false; staffPointer.lastUpAt = Date.now(); };
  document.addEventListener('pointerup', lifted, true);
  document.addEventListener('pointercancel', lifted, true);
}

// Keeps the browser from selecting text, showing a menu or panning, and adds a
// 14 px touch target around the text without shifting layout.
export const STAFF_HOLD_STYLE = {
  userSelect: 'none',
  WebkitTouchCallout: 'none',
  touchAction: 'none',
  padding: '14px',
  margin: '-14px',
};

/**
 * Pointer handlers that call onHold after the pointer stays down on the element
 * for 5 seconds. Releasing, leaving, canceling or moving past 24 px cancels it.
 * With no onHold the handlers are empty, so the element does nothing.
 */
export const useStaffHold = (onHold) => {
  const timer = useRef(null);
  const origin = useRef(null);
  const latest = useRef(onHold);
  latest.current = onHold;

  const cancel = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = null;
    origin.current = null;
  }, []);

  const start = useCallback((e) => {
    cancel();
    staffPointer.down = true;
    staffPointer.downAt = Date.now();
    origin.current = { x: e?.clientX ?? 0, y: e?.clientY ?? 0 };
    timer.current = setTimeout(() => {
      timer.current = null;
      origin.current = null;
      if (latest.current) latest.current();
    }, STAFF_HOLD_MS);
  }, [cancel]);

  const move = useCallback((e) => {
    if (!timer.current || !origin.current) return;
    const dx = (e?.clientX ?? origin.current.x) - origin.current.x;
    const dy = (e?.clientY ?? origin.current.y) - origin.current.y;
    if (dx * dx + dy * dy > STAFF_HOLD_MOVE_PX * STAFF_HOLD_MOVE_PX) {
      cancel();
    }
  }, [cancel]);

  useEffect(() => cancel, [cancel]);

  return useMemo(
    () => (onHold
      ? {
          onPointerDown: start,
          onPointerMove: move,
          onPointerUp: cancel,
          onPointerLeave: cancel,
          onPointerCancel: cancel,
          onContextMenu: (e) => e.preventDefault(),
          'data-staff-hold': 'true',
        }
      : {}),
    [Boolean(onHold), start, move, cancel] // eslint-disable-line react-hooks/exhaustive-deps
  );
};
