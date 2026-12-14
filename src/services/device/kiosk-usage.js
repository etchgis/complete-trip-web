import config from '../../config';
import { getKioskToken } from './kiosk-token';

// A rider's visit counts once. A tap after this much quiet starts a new visit,
// the same time the booking screens use to give up on an unattended kiosk.
export const SESSION_IDLE_MS = 120000;
const CALL_TIMEOUT_MS = 10000;
const ACTIVITY_EVENTS = ['pointerdown', 'keydown'];

let lastActivityAt = null;
let removeListeners = null;

// Tells the sign-in service that a visit started. The call carries only the kiosk
// token: no body, no rider details. It is skipped when the kiosk has no token, and
// every failure is swallowed so a rider never sees it.
export const sendKioskSession = async () => {
  try {
    const token = await getKioskToken();
    if (!token) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CALL_TIMEOUT_MS);
    try {
      await fetch(`${config.SERVICES.signin.url}/device/kiosk-session`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  } catch (e) {
    // A missed count is accepted. Nothing is retried or kept.
  }
};

// Called for every touch or key press. The first one after a quiet time starts a visit.
export const noteKioskActivity = (now = Date.now()) => {
  const startsVisit = lastActivityAt === null || now - lastActivityAt > SESSION_IDLE_MS;
  lastActivityAt = now;
  if (startsVisit) sendKioskSession();
};

/**
 * Starts counting visits for this page. Safe to call again; it listens once.
 * Returns a function that stops it.
 */
export const startKioskUsage = () => {
  if (removeListeners) return removeListeners;
  const handler = () => noteKioskActivity();
  ACTIVITY_EVENTS.forEach((name) => window.addEventListener(name, handler, true));
  removeListeners = () => {
    ACTIVITY_EVENTS.forEach((name) => window.removeEventListener(name, handler, true));
    removeListeners = null;
  };
  return removeListeners;
};

export const resetKioskUsageForTests = () => {
  if (removeListeners) removeListeners();
  lastActivityAt = null;
};
