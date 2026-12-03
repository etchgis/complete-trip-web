import { useCallback, useEffect, useMemo, useRef } from 'react';

export const STAFF_HOLD_MS = 5000;
export const STAFF_HOLD_MOVE_PX = 24;

// Keeps the browser from selecting text, showing a menu or panning, and adds a
// 14 px touch target around the text without shifting layout.
export const STAFF_HOLD_STYLE = {
  userSelect: 'none',
  WebkitTouchCallout: 'none',
  touchAction: 'none',
  padding: '14px',
  marginLeft: '-14px',
  marginRight: '-14px',
  marginBottom: '-14px',
  marginTop: '-14px',
};

const eventPointerId = (e) => e?.pointerId ?? e?.nativeEvent?.pointerId;

const samePointer = (active, e) => {
  const id = eventPointerId(e);
  return active == null || id == null || id === active;
};

/**
 * Pointer handlers that call onHold after one pointer stays down on the element
 * for 5 seconds. Releasing, leaving, canceling or moving past 24 px cancels it.
 * Events from any other pointer are ignored. With no onHold the handlers are empty.
 */
export const useStaffHold = (onHold, guard = null) => {
  const timer = useRef(null);
  const origin = useRef(null);
  const pointerId = useRef(undefined);
  const latest = useRef(onHold);
  latest.current = onHold;

  const clear = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = null;
    origin.current = null;
    pointerId.current = undefined;
  }, []);

  const start = useCallback((e) => {
    if (timer.current) return;
    const id = eventPointerId(e);
    pointerId.current = id;
    if (guard) {
      guard.current = {
        down: true,
        downAt: Date.now(),
        lastUpAt: guard.current?.lastUpAt ?? 0,
        pointerId: id,
      };
    }
    origin.current = { x: e?.clientX ?? 0, y: e?.clientY ?? 0 };
    timer.current = setTimeout(() => {
      clear();
      if (latest.current) latest.current();
    }, STAFF_HOLD_MS);
  }, [clear, guard]);

  const move = useCallback((e) => {
    if (!timer.current || !origin.current) return;
    if (!samePointer(pointerId.current, e)) return;
    const dx = (e?.clientX ?? origin.current.x) - origin.current.x;
    const dy = (e?.clientY ?? origin.current.y) - origin.current.y;
    if (dx * dx + dy * dy > STAFF_HOLD_MOVE_PX * STAFF_HOLD_MOVE_PX) {
      clear();
    }
  }, [clear]);

  const end = useCallback((e) => {
    if (!timer.current || !samePointer(pointerId.current, e)) return;
    clear();
  }, [clear]);

  useEffect(() => clear, [clear]);

  // Note when the holding pointer lifts, so the code box can ignore the tap
  // sent on lifting. Events from any other pointer are ignored.
  useEffect(() => {
    if (!onHold || !guard || typeof document === 'undefined') return undefined;
    const lifted = (e) => {
      if (!guard.current?.down || !samePointer(guard.current.pointerId, e)) return;
      guard.current = { ...guard.current, down: false, lastUpAt: Date.now(), pointerId: undefined };
    };
    document.addEventListener('pointerup', lifted, true);
    document.addEventListener('pointercancel', lifted, true);
    return () => {
      document.removeEventListener('pointerup', lifted, true);
      document.removeEventListener('pointercancel', lifted, true);
    };
  }, [Boolean(onHold), guard]); // eslint-disable-line react-hooks/exhaustive-deps

  return useMemo(
    () => (onHold
      ? {
          onPointerDown: start,
          onPointerMove: move,
          onPointerUp: end,
          onPointerLeave: end,
          onPointerCancel: end,
          onContextMenu: (e) => e.preventDefault(),
          'data-staff-hold': 'true',
        }
      : {}),
    [Boolean(onHold), start, move, end] // eslint-disable-line react-hooks/exhaustive-deps
  );
};
