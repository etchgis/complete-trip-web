import config from '../../config';

// A new code is 6 digits. An older code, good for up to a day after it was made,
// has 8 characters from this list, which leaves out 0, O, 1, I and L.
export const ALLOWED_CODE_CHARS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const CODE_LENGTH = 8;
const SHORT_CODE_LENGTH = 6;

/** Digits only: a six-digit code, as far as it has been typed. Anything with a letter is an older code. */
const isDigits = (code) => /^\d*$/.test(code);

/** True when the code is complete: 6 digits, or an older 8-character code. */
export const isCompleteCode = (code) => (isDigits(code) ? code.length === SHORT_CODE_LENGTH || code.length === CODE_LENGTH : code.length === CODE_LENGTH);

/**
 * What the field keeps while a person types. Digits only stay digits, 0 to 9. If a
 * letter is typed it is an older code, so only the allowed characters stay. At most 8.
 */
export const filterCodeInput = (value) => {
  const upper = String(value || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (isDigits(upper)) return upper.slice(0, CODE_LENGTH);
  return upper
    .split('')
    .filter((c) => ALLOWED_CODE_CHARS.includes(c))
    .slice(0, CODE_LENGTH)
    .join('');
};

/** Shows six digits as 123 456 and an older code as XXXX-XXXX. */
export const formatCode = (code) => {
  if (isDigits(code) && code.length <= SHORT_CODE_LENGTH) {
    return code.length > 3 ? `${code.slice(0, 3)} ${code.slice(3)}` : code;
  }
  return code.length > 4 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
};

/** The form the sign-in service wants: uppercase, no spaces and no dashes. */
export const normalizeCode = (value) => String(value || '').toUpperCase().replace(/[\s-]/g, '');

// Today the pickup line comes from the kiosk definition. This is the one place
// to change when the line comes from the server.
export const getKioskPickupLine = (kioskConfig) => kioskConfig?.pickupDescription || '';

/**
 * The viewport the sign-in service accepts: whole width and height from 1 to
 * 10000 and a pixel ratio from 0.5 to 8. Anything else answers null, and the
 * request leaves the field out, so a zoomed or odd window never refuses a code.
 */
export const cleanViewport = (width, height, devicePixelRatio) => {
  const w = Math.round(width);
  const h = Math.round(height);
  const ok = Number.isFinite(w) && Number.isFinite(h) && Number.isFinite(devicePixelRatio)
    && w >= 1 && w <= 10000 && h >= 1 && h <= 10000
    && devicePixelRatio >= 0.5 && devicePixelRatio <= 8;
  return ok ? { width: w, height: h, devicePixelRatio } : null;
};

const codeOf = (body) => body?.code || body?.error?.code || null;

const kindFor = (status, body) => {
  const code = codeOf(body);
  if (status === 400 || status === 401) return 'invalid';
  if (status === 410) {
    if (code === 'CODE_USED') return 'used';
    if (code === 'CODE_EXPIRED') return 'expired';
    if (code === 'CODE_CANCELED') return 'canceled';
    return 'invalid';
  }
  if (status === 429) return 'tooMany';
  // Only the service's own answer means paused. A gateway 503 is a bad connection.
  if (status === 503) return ['SETUP_PAUSED', 'DISABLED'].includes(code) ? 'paused' : 'network';
  if (status >= 400 && status < 500) return 'invalid';
  return 'network';
};

/**
 * Trade a setup code for this tablet's kiosk identity. The same code with the
 * same key is safe to send again, so a 'network' answer means: send it again.
 * The code is never logged.
 * @returns {Promise<{ok: true, deviceId, organizationId, locationId, label} | {ok: false, kind: string}>}
 */
export const redeemKioskCode = async ({ code, publicKeyJwk, installId, viewport }) => {
  const body = {
    code: normalizeCode(code),
    publicKeyJwk,
    installId,
    platform: 'web',
    model: String(globalThis.navigator?.userAgent || '').slice(0, 128),
  };
  if (viewport) body.viewport = viewport;
  const appVersion = import.meta.env?.VITE_APP_VERSION;
  if (appVersion) body.appVersion = String(appVersion).slice(0, 64);

  let response;
  try {
    response = await fetch(`${config.SERVICES.signin.url}/device/redeem-kiosk-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch (e) {
    return { ok: false, kind: 'network' };
  }
  const answer = await response.json().catch(() => null);
  if (response.status === 200) {
    const { deviceId, organizationId, locationId, label } = answer || {};
    if (deviceId && organizationId && label) {
      // A kiosk set up without a location has none until one is chosen.
      return { ok: true, deviceId, organizationId, locationId: locationId || null, label };
    }
    return { ok: false, kind: 'network' };
  }
  const kind = kindFor(response.status, answer);
  const seconds = Number(response.headers?.get?.('Retry-After'));
  if (kind === 'tooMany' && Number.isFinite(seconds) && seconds > 0) {
    return { ok: false, kind, retryAfterMs: seconds * 1000 };
  }
  return { ok: false, kind };
};
