import config from '../../config';
import { signKioskNonce } from './kiosk-crypto';
import { loadKioskKeyPair } from './kiosk-key-storage';
import { clearKioskRemoved, getKioskIdentityState, initKioskIdentityState, markKioskRemoved } from './kiosk-identity';

// A token is refreshed when less than this is left.
const REFRESH_BEFORE_MS = 2 * 60 * 1000;
const FIRST_WAIT_MS = 5000;
const LONGEST_WAIT_MS = 60000;

// The token lives in memory only. It is never stored and never logged.
let held = null;
let failures = 0;
let nextTryAt = 0;
let inFlight = null;

/** How long to wait after this many failed tries in a row: 5 s, doubling, up to 60 s. */
export const waitAfterFailures = (count) => Math.min(FIRST_WAIT_MS * 2 ** (count - 1), LONGEST_WAIT_MS);

export const forgetHeldKioskToken = () => {
  held = null;
  failures = 0;
  nextTryAt = 0;
  inFlight = null;
};

const toBase64Url = (bytes) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const fromBase64Url = (text) => {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(text.length / 4) * 4, '=');
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
};

// A sign-in call that has not answered by now is given up, so a half-dead
// connection cannot hold a booking.
const CALL_TIMEOUT_MS = 10000;

const post = async (path, payload) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CALL_TIMEOUT_MS);
  try {
    const response = await fetch(`${config.SERVICES.signin.url}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const body = await response.json().catch(() => null);
    return { status: response.status, code: body?.code || body?.error?.code || null, body };
  } finally {
    clearTimeout(timer);
  }
};

const REMOVED_CODES = ['DEVICE_REVOKED'];

// One full round: challenge, sign, token. Answers a token, 'removed' or null.
const fetchToken = async (identity) => {
  const keyPair = await loadKioskKeyPair();
  if (!keyPair?.privateKey) return null;
  let sawNotFound = false;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const challenge = await post('/device/token/challenge', { deviceId: identity.deviceId });
    if (challenge.status === 403 && REMOVED_CODES.includes(challenge.code)) return 'removed';
    if (challenge.status === 404 && challenge.code === 'DEVICE_NOT_FOUND') {
      if (sawNotFound) return 'removed';
      sawNotFound = true;
      continue;
    }
    const nonce = challenge.body?.nonce;
    if (challenge.status !== 200 || typeof nonce !== 'string') return null;

    const signature = toBase64Url(await signKioskNonce(keyPair.privateKey, fromBase64Url(nonce)));
    const answer = await post('/device/token', { deviceId: identity.deviceId, nonce, signature });
    if (answer.status === 403 && REMOVED_CODES.includes(answer.code)) return 'removed';
    if (answer.status === 404 && answer.code === 'DEVICE_NOT_FOUND') {
      if (sawNotFound) return 'removed';
      sawNotFound = true;
      continue;
    }
    if (answer.status === 401 && answer.code === 'INVALID_CHALLENGE') continue;
    const expiresAt = Date.parse(answer.body?.expiresAt);
    if (answer.status === 200 && typeof answer.body?.token === 'string' && Number.isFinite(expiresAt)) {
      return { token: answer.body.token, expiresAt };
    }
    return null;
  }
  return null;
};

const heldIsValid = () => held && held.expiresAt > Date.now();

const refresh = async (identity) => {
  let result = null;
  try {
    result = await fetchToken(identity);
  } catch (e) {
    result = null;
  }
  // The kiosk was set up again while this ran: the answer is for the old identity.
  if (getKioskIdentityState().identity?.deviceId !== identity.deviceId) return null;
  if (result === 'removed') {
    held = null;
    markKioskRemoved();
    return null;
  }
  if (result) {
    held = result;
    failures = 0;
    nextTryAt = 0;
    return held.token;
  }
  // A failed try keeps the held token and the identity. The next try waits.
  failures += 1;
  nextTryAt = Date.now() + waitAfterFailures(failures);
  return heldIsValid() ? held.token : null;
};

/** Resolves when a refresh that is running has finished. */
export const kioskTokenRefreshDone = () => inFlight || Promise.resolve();

const startRefresh = (identity) => {
  if (!inFlight) {
    const run = refresh(identity).finally(() => { if (inFlight === run) inFlight = null; });
    inFlight = run;
  }
  return inFlight;
};

/**
 * A current kiosk token for the Rides calls, or null when there is none. While
 * the held token is still good it is returned at once, and a refresh that is
 * due runs behind it. A failed refresh keeps the held token until it expires.
 */
export const getKioskToken = async () => {
  const { identity, removed } = (await initKioskIdentityState(), getKioskIdentityState());
  if (!identity || removed) return null;
  if (heldIsValid()) {
    const due = held.expiresAt - Date.now() < REFRESH_BEFORE_MS;
    if (due && Date.now() >= nextTryAt) startRefresh(identity);
    return held.token;
  }
  return startRefresh(identity);
};

/**
 * Gets a token in the background so the first booking finds one ready. It never
 * throws and never shows anything.
 */
export const warmKioskToken = async () => {
  try {
    await getKioskToken();
  } catch (e) {
    // The next booking asks again.
  }
};

/**
 * A removed answer can be wrong (for example two quick misses during a service
 * restart). This makes one token try for a kiosk that shows as removed and
 * clears the removed state when it works. It answers true when it cleared.
 */
export const recheckRemovedKiosk = async () => {
  const { identity, removed } = getKioskIdentityState();
  if (!identity || !removed) return false;
  let result = null;
  try {
    result = await fetchToken(identity);
  } catch (e) {
    result = null;
  }
  if (getKioskIdentityState().identity?.deviceId !== identity.deviceId) return false;
  if (!result || result === 'removed') return false;
  held = result;
  failures = 0;
  nextTryAt = 0;
  clearKioskRemoved();
  return true;
};
