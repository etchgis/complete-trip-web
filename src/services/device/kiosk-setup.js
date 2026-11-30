import config from '../../config';

// The code has 8 characters from this list. It leaves out 0, O, 1, I and L.
export const ALLOWED_CODE_CHARS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const CODE_LENGTH = 8;

/** What the field keeps while a person types: allowed characters only, at most 8. */
export const filterCodeInput = (value) =>
  String(value || '')
    .toUpperCase()
    .split('')
    .filter((c) => ALLOWED_CODE_CHARS.includes(c))
    .slice(0, CODE_LENGTH)
    .join('');

/** Shows the code as XXXX-XXXX. */
export const formatCode = (code) => (code.length > 4 ? `${code.slice(0, 4)}-${code.slice(4)}` : code);

/** The form the sign-in service wants: uppercase, no spaces and no dashes. */
export const normalizeCode = (value) => String(value || '').toUpperCase().replace(/[\s-]/g, '');

// Today the pickup line comes from the kiosk definition. This is the one place
// to change when the line comes from the server.
export const getKioskPickupLine = (kioskConfig) => kioskConfig?.pickupDescription || '';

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
  if (status === 503) return 'paused';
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
    viewport,
  };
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
  return { ok: false, kind: kindFor(response.status, answer) };
};
