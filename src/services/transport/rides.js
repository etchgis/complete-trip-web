import config from '../../config';
import { GATE_REFUSAL_CODES, RideRequestError } from './rideRequestError';
import { getKioskDeviceCredential, isWalkUpDemoActive } from '../../models/kiosk-walkup';
import { getKioskToken } from '../device/kiosk-token';
import { hasUsableKioskIdentity } from '../device/kiosk-identity';
import { demoPinRequest, demoWalkUpRequest } from './demoRides';

export { RideRequestError, GATE_REFUSAL_CODES };

// The server sends refusals as { error: { code, message } }. Gate refusals are
// flat { code, message }. Read either shape.
const codeOf = json => json?.error?.code ?? json?.code;
const messageOf = json => json?.error?.message ?? json?.message;

// The walk-up calls use the short-lived token that the kiosk's own key earns.
// A test build may set a credential in browser storage instead.
// How long a booking waits for a token. It is shorter than the booking screen's
// own wait, so no ride request goes out after the rider was told it failed.
export const TOKEN_WAIT_MS = 8000;

const tokenWithin = (ms) => {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve(null), ms); });
  return Promise.race([getKioskToken(), late]).finally(() => clearTimeout(timer));
};

const walkUpCredential = async () => {
  const credential = getKioskDeviceCredential() || (await tokenWithin(TOKEN_WAIT_MS));
  if (credential) return credential;
  // A kiosk that is set up but has no token yet (the network is down) has not
  // been refused. Nothing was sent, so the caller may try again.
  if (hasUsableKioskIdentity()) throw new RideRequestError('no kiosk token yet', { retryable: true });
  return null;
};

const rides = {

  request(organizationId, datetime, direction, pickup, dropoff, driverId, passengers, phone, pin, idempotencyKey) {
    // Demo kiosk pages get canned answers and send nothing.
    if (isWalkUpDemoActive()) return demoPinRequest({ phone, pin, idempotencyKey });
    const body = {
      organization: organizationId,
      passengers: passengers || 1,
      datetime,
      direction,
      pickup,
      dropoff,
      status: 'scheduled',
      phone,
      pin
    };
    if (driverId) {
      body.driver = driverId;
    }
    const headers = {
      // Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      'x-api-key': config.SERVICES.rides.xApiKey,
    };
    // The caller sends one key per booking and reuses it when it retries, so a
    // retry after a lost reply returns the first ride instead of booking again.
    if (idempotencyKey) {
      headers['Idempotency-Key'] = idempotencyKey;
    }
    return fetch(`${config.SERVICES.rides.url}/request`, {
      method: 'POST',
      body: JSON.stringify(body),
      headers,
    }).then(async (response) => {
      if (response.status === 200) {
        const json = await response.json();
        fetch(`${config.SERVICES.plans.url}/ride/${json.id}`, {
          method: 'PATCH',
          headers: {
            // Authorization: `Bearer ${accessToken}`,
            'X-Organization-Id': organizationId,
            // 'x-api-key': config.SERVICES.plans.xApiKey,
          },
        });
        return json;
      }
      // A 409 means a request with the same key is still being processed.
      // Retrying with that key resolves to its ride once it records, so the
      // caller is told to keep the key rather than treat this as a failure.
      // A 409 with a gate refusal code is final instead: it carries the
      // rider-facing message and the same key must not be retried.
      if (response.status === 409) {
        const refusal = await response.json().catch(() => null);
        if (GATE_REFUSAL_CODES.includes(refusal?.code)) {
          throw new RideRequestError(refusal.message, {
            status: 409,
            code: refusal.code,
          });
        }
        throw new RideRequestError('ride request still processing', {
          status: 409,
          retryable: true,
        });
      }
      const json = await response.json().catch(() => null);
      throw new RideRequestError(json?.message || json?.error?.message, {
        status: response.status,
      });
    }).catch((err) => {
      // A definitive refusal is passed through unchanged. Anything else is a
      // dropped connection or a reply we could not read, which leaves the
      // ride's outcome unknown, so it is marked retryable with the same key.
      if (err instanceof RideRequestError) throw err;
      throw new RideRequestError(err?.message, { retryable: true });
    });
  },

  // Books a ride for a rider at a kiosk, using a name and phone number instead
  // of a PIN. The Bearer token is what the server trusts; the x-api-key is sent
  // only because the gateway requires it, and it is public, so it proves
  // nothing about the caller.
  requestWalkUp({ firstName, lastName, phone, email, dropoff, passengers, language, idempotencyKey }) {
    if (isWalkUpDemoActive()) return demoWalkUpRequest({ phone, idempotencyKey });
    return walkUpCredential().then((credential) => {
    if (!credential) {
      throw new RideRequestError('device not trusted', { status: 401, code: 'DEVICE_NOT_TRUSTED' });
    }
    const body = {
      firstName,
      lastName,
      phone,
      dropoff,
      passengers: passengers || 1,
      language,
    };
    if (email) body.email = email;
    const headers = {
      'Content-Type': 'application/json',
      'x-api-key': config.SERVICES.rides.xApiKey,
      Authorization: `Bearer ${credential}`,
    };
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
    return fetch(`${config.SERVICES.rides.url}/kiosk/request`, {
      method: 'POST',
      body: JSON.stringify(body),
      headers,
    }).then(async (response) => {
      if (response.status === 200) return response.json();
      if (response.status === 409) {
        const refusal = await response.json().catch(() => null);
        if (['KEY_REUSED', ...GATE_REFUSAL_CODES].includes(codeOf(refusal))) {
          throw new RideRequestError(messageOf(refusal), { status: 409, code: codeOf(refusal) });
        }
        throw new RideRequestError('ride request still processing', { status: 409, retryable: true });
      }
      if (response.status === 429) {
        throw new RideRequestError('too many requests', { status: 429, code: 'TRY_LATER' });
      }
      if (response.status === 401) {
        throw new RideRequestError('device not trusted', { status: 401, code: 'DEVICE_NOT_TRUSTED' });
      }
      // A server error or gateway timeout may have come after the ride was
      // created, so the caller keeps the same key and may retry.
      if (response.status >= 500) {
        throw new RideRequestError('ride request failed', { status: response.status, retryable: true });
      }
      const json = await response.json().catch(() => null);
      throw new RideRequestError(messageOf(json), { status: response.status, code: codeOf(json) });
    });
    }).catch((err) => {
      if (err instanceof RideRequestError) throw err;
      throw new RideRequestError(err?.message, { retryable: true });
    });
  },

  // Asks the server whether a booking key booked a ride. The key must come from
  // this same device: the server looks it up under the device's own credential.
  // Resolves with { state: 'booked', ride } , { state: 'not_booked' } or
  // { state: 'in_progress' }. Anything else rejects as a lost answer.
  lookupWalkUp({ idempotencyKey, signal }) {
    if (isWalkUpDemoActive()) return Promise.resolve({ state: 'in_progress' });
    return walkUpCredential().then((credential) => {
    if (!credential) {
      throw new RideRequestError('device not trusted', { status: 401, code: 'DEVICE_NOT_TRUSTED' });
    }
    return fetch(`${config.SERVICES.rides.url}/kiosk/request/status`, {
      method: 'POST',
      signal,
      headers: {
        'x-api-key': config.SERVICES.rides.xApiKey,
        Authorization: `Bearer ${credential}`,
        'Idempotency-Key': idempotencyKey,
      },
    }).then(async (response) => {
      const json = response.status === 200 ? await response.json().catch(() => null) : null;
      if (['booked', 'not_booked', 'in_progress'].includes(json?.state)) return json;
      throw new RideRequestError('ride lookup failed', { status: response.status, retryable: true });
    });
    }).catch((err) => {
      if (err instanceof RideRequestError) throw err;
      throw new RideRequestError(err?.message, { retryable: true });
    });
  },

};

export default rides;
