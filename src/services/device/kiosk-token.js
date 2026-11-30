import config from '../../config';
import { signKioskNonce } from './kiosk-crypto';
import { loadKioskKeyPair } from './kiosk-key-storage';
import { getKioskIdentityState, initKioskIdentityState, markKioskRemoved } from './kiosk-identity';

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

const post = async (path, payload) => {
  const response = await fetch(`${config.SERVICES.signin.url}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const body = await response.json().catch(() => null);
  return { status: response.status, code: body?.code || body?.error?.code || null, body };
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

/**
 * A current kiosk token for the Rides calls, or null when there is none. It
 * refreshes in the background of the caller when under 2 minutes remain, and
 * keeps using the held token while the network or the service is down.
 */
export const getKioskToken = async () => {
  const { identity, removed } = (await initKioskIdentityState(), getKioskIdentityState());
  if (!identity || removed) return null;
  if (held && held.expiresAt - Date.now() >= REFRESH_BEFORE_MS) return held.token;
  if (heldIsValid() && Date.now() < nextTryAt) return held.token;
  if (!inFlight) {
    inFlight = refresh(identity).finally(() => { inFlight = null; });
  }
  return inFlight;
};
