import { useCallback, useEffect, useMemo, useRef } from 'react';

export const STAFF_HOLD_MS = 5000;

/**
 * Pointer handlers that call onHold after the pointer stays down on the element
 * for 5 seconds. Letting go, moving away or leaving the element cancels it.
 * With no onHold the handlers are empty, so the element does nothing.
 */
export const useStaffHold = (onHold) => {
  const timer = useRef(null);
  const latest = useRef(onHold);
  latest.current = onHold;

  const cancel = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = null;
  }, []);

  const start = useCallback(() => {
    cancel();
    timer.current = setTimeout(() => {
      timer.current = null;
      if (latest.current) latest.current();
    }, STAFF_HOLD_MS);
  }, [cancel]);

  useEffect(() => cancel, [cancel]);

  return useMemo(
    () => (onHold
      ? {
          onPointerDown: start,
          onPointerUp: cancel,
          onPointerLeave: cancel,
          onPointerCancel: cancel,
          onContextMenu: (e) => e.preventDefault(),
          'data-staff-hold': 'true',
        }
      : {}),
    [Boolean(onHold), start, cancel] // eslint-disable-line react-hooks/exhaustive-deps
  );
};
