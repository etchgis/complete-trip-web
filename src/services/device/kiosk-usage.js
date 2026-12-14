import config from '../../config';
import { getKioskToken } from './kiosk-token';

// A rider's visit counts once. A tap after this much quiet starts a new visit,
// the same time the booking screens use to give up on an unattended kiosk.
export const SESSION_IDLE_MS = 120000;
const CALL_TIMEOUT_MS = 10000;
const ACTIVITY_EVENTS = ['pointerdown', 'keydown'];

const STORAGE_KEY = 'kioskUsageLastActivity';

// Held in memory and in session storage, so the page reload after a booking
// does not start a second visit. Storage can fail or be missing; memory still works.
let lastActivityAt;
let removeListeners = null;

const readLastActivity = () => {
  if (lastActivityAt !== undefined) return lastActivityAt;
  let stored = null;
  try {
    const value = Number(window.sessionStorage.getItem(STORAGE_KEY));
    stored = Number.isFinite(value) && value > 0 ? value : null;
  } catch (e) {
    stored = null;
  }
  lastActivityAt = stored;
  return stored;
};

const writeLastActivity = (now) => {
  lastActivityAt = now;
  try {
    window.sessionStorage.setItem(STORAGE_KEY, String(now));
  } catch (e) {
    // Memory alone is enough until the next reload.
  }
};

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
  const previous = readLastActivity();
  const startsVisit = previous === null || now - previous > SESSION_IDLE_MS || now < previous;
  writeLastActivity(now);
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

// Forgets what is held in memory, as a page reload does. Session storage stays.
export const forgetKioskUsageMemoryForTests = () => {
  if (removeListeners) removeListeners();
  lastActivityAt = undefined;
};

export const resetKioskUsageForTests = () => {
  forgetKioskUsageMemoryForTests();
  try { window.sessionStorage.removeItem(STORAGE_KEY); } catch (e) { /* none */ }
};
