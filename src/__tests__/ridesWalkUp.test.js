// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import rides from '../services/transport/rides';
import config from '../config';

const call = (email = '') =>
  rides.requestWalkUp({
    firstName: 'Ana',
    lastName: 'Diaz',
    phone: '7165550123',
    email,
    dropoff: { title: 'x', coordinates: [-78, 42] },
    passengers: 1,
    language: 'en',
    idempotencyKey: 'key-1',
  });

const bookingPayload = {
  firstName: 'Ana',
  lastName: 'Diaz',
  phone: '7165550123',
  dropoff: { title: 'x', coordinates: [-78, 42] },
  passengers: 1,
  language: 'en',
};

import replies from './fixtures/kioskReplies.json';

const captured = name => vi.fn().mockResolvedValue({ status: replies[name].status, json: async () => replies[name].body });
const reply = (status, body) => vi.fn().mockResolvedValue({ status, json: async () => body });

beforeEach(() => {
  vi.stubEnv('VITE_KIOSK_ALLOW_ORG_OVERRIDE', 'true');
  localStorage.setItem('kioskDeviceCredential', 'cred-abc');
});
afterEach(() => {
  vi.unstubAllEnvs();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('rides.requestWalkUp', () => {
  test('posts to the kiosk route with Bearer and Idempotency-Key', async () => {
    const fetchSpy = reply(200, { id: 'r1' });
    vi.stubGlobal('fetch', fetchSpy);
    expect(await call()).toEqual({ id: 'r1' });
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe(`${config.SERVICES.rides.url}/kiosk/request`);
    expect(init.headers.Authorization).toBe('Bearer cred-abc');
    expect(init.headers['Idempotency-Key']).toBe('key-1');
    expect(JSON.parse(init.body)).toEqual(bookingPayload);
  });

  test('serializes a supplied email in the request body', async () => {
    const fetchSpy = reply(200, { id: 'r1' });
    vi.stubGlobal('fetch', fetchSpy);
    await call('ana@example.com');
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toEqual({
      ...bookingPayload,
      email: 'ana@example.com',
    });
  });

  test('omits email from the request body when it is undefined', async () => {
    const fetchSpy = reply(200, { id: 'r1' });
    vi.stubGlobal('fetch', fetchSpy);
    await rides.requestWalkUp({ firstName: 'Ana', phone: '7165550123' });
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).not.toHaveProperty('email');
  });

  test('429 maps to TRY_LATER and 401 to DEVICE_NOT_TRUSTED', async () => {
    vi.stubGlobal('fetch', reply(429, {}));
    await expect(call()).rejects.toMatchObject({ status: 429, code: 'TRY_LATER' });
    vi.stubGlobal('fetch', reply(401, {}));
    await expect(call()).rejects.toMatchObject({ status: 401, code: 'DEVICE_NOT_TRUSTED' });
  });

  test('the real gate refusal is final and the real in-progress reply is retryable', async () => {
    vi.stubGlobal('fetch', captured('gate409'));
    await expect(call()).rejects.toMatchObject({ code: 'SERVICE_CLOSED', retryable: false, message: 'closed' });
    vi.stubGlobal('fetch', captured('inProgress409'));
    await expect(call()).rejects.toMatchObject({ status: 409, retryable: true });
  });

  test('reads KEY_REUSED from the real 422 reply', async () => {
    vi.stubGlobal('fetch', captured('keyReused422'));
    await expect(call()).rejects.toMatchObject({ status: 422, code: 'KEY_REUSED', retryable: false, message: 'This key was used for a different request.' });
  });

  test('reads KEY_REUSED from a flat 422 reply', async () => {
    vi.stubGlobal('fetch', reply(422, { code: 'KEY_REUSED' }));
    await expect(call()).rejects.toMatchObject({ status: 422, code: 'KEY_REUSED' });
  });

  test('returns the real booked reply, with the ride time', async () => {
    vi.stubGlobal('fetch', captured('booked200'));
    expect(await call()).toEqual(replies.booked200.body);
    expect(replies.booked200.body.datetime).toEqual(expect.any(Number));
  });

  test('the real 503 reply is retryable', async () => {
    vi.stubGlobal('fetch', captured('error503'));
    await expect(call()).rejects.toMatchObject({ status: 503, retryable: true });
  });

  test('a 5xx may have booked, so it is retryable', async () => {
    vi.stubGlobal('fetch', reply(504, {}));
    await expect(call()).rejects.toMatchObject({ status: 504, retryable: true });
  });

  test('without a credential nothing is sent', async () => {
    localStorage.clear();
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(call()).rejects.toMatchObject({ code: 'DEVICE_NOT_TRUSTED' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('rides.lookupWalkUp', () => {
  test('passes the abort signal to an outstanding fetch', async () => {
    const controller = new AbortController();
    const fetchSpy = vi.fn((url, { signal }) => new Promise((resolve, reject) => {
      signal?.addEventListener('abort', () => reject(new Error('aborted')));
    }));
    vi.stubGlobal('fetch', fetchSpy);
    const lookup = rides.lookupWalkUp({ idempotencyKey: 'key-1', signal: controller.signal });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(fetchSpy.mock.calls[0][1].signal).toBe(controller.signal);
    controller.abort();
    await expect(lookup).rejects.toMatchObject({ retryable: true });
  });
  test('posts only the key and the device credential to the status route', async () => {
    const fetchSpy = reply(200, { state: 'not_booked' });
    vi.stubGlobal('fetch', fetchSpy);
    expect(await rides.lookupWalkUp({ idempotencyKey: 'key-1' })).toEqual({ state: 'not_booked' });
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe(`${config.SERVICES.rides.url}/kiosk/request/status`);
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer cred-abc');
    expect(init.headers['Idempotency-Key']).toBe('key-1');
    expect(init.body).toBeUndefined();
  });

  test('returns a booked ride with its time', async () => {
    const answer = { state: 'booked', ride: { id: 'r1', datetime: 1700000000000 } };
    vi.stubGlobal('fetch', reply(200, answer));
    expect(await rides.lookupWalkUp({ idempotencyKey: 'key-1' })).toEqual(answer);
  });

  test('an error status, an unknown state or a network failure rejects as a lost answer', async () => {
    for (const fetchSpy of [reply(503, {}), reply(401, {}), reply(200, { state: 'maybe' }), vi.fn().mockRejectedValue(new Error('offline'))]) {
      vi.stubGlobal('fetch', fetchSpy);
      await expect(rides.lookupWalkUp({ idempotencyKey: 'key-1' })).rejects.toMatchObject({ retryable: true });
    }
  });

  test('without a credential nothing is sent', async () => {
    localStorage.clear();
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(rides.lookupWalkUp({ idempotencyKey: 'key-1' })).rejects.toMatchObject({ code: 'DEVICE_NOT_TRUSTED' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('rides.lookupWalkUp with the real replies', () => {
  test.each(['lookupBooked', 'lookupNotBooked', 'lookupInProgress'])('reads %s', async name => {
    vi.stubGlobal('fetch', captured(name));
    expect(await rides.lookupWalkUp({ idempotencyKey: 'key-1' })).toEqual(replies[name].body);
  });
});

describe('rides walk-up calls with a device token', () => {
  test('use the token from getKioskToken when no test credential is set', async () => {
    localStorage.clear();
    vi.resetModules();
    vi.doMock('../services/device/kiosk-token', () => ({ getKioskToken: vi.fn().mockResolvedValue('tok-live') }));
    const { default: freshRides } = await import('../services/transport/rides');
    const fetchMock = reply(200, { id: 'ride-1' });
    vi.stubGlobal('fetch', fetchMock);
    await freshRides.requestWalkUp({ firstName: 'Ana', lastName: 'Diaz', phone: '7165550123', dropoff: {}, passengers: 1, language: 'en', idempotencyKey: 'k' });
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer tok-live');
    fetchMock.mockClear();
    vi.stubGlobal('fetch', fetchMock);
    await freshRides.lookupWalkUp({ idempotencyKey: 'k' }).catch(() => {});
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer tok-live');
    vi.doUnmock('../services/device/kiosk-token');
  });

  test('with no token and no identity the call is refused as not trusted', async () => {
    localStorage.clear();
    vi.resetModules();
    vi.doMock('../services/device/kiosk-token', () => ({ getKioskToken: vi.fn().mockResolvedValue(null) }));
    const { default: freshRides } = await import('../services/transport/rides');
    vi.stubGlobal('fetch', vi.fn());
    await expect(freshRides.requestWalkUp({ firstName: 'A', lastName: 'B', phone: '7165550123', dropoff: {}, language: 'en', idempotencyKey: 'k' }))
      .rejects.toMatchObject({ status: 401, code: 'DEVICE_NOT_TRUSTED' });
    expect(fetch).not.toHaveBeenCalled();
    vi.doUnmock('../services/device/kiosk-token');
  });
});

describe('the browser-storage credential', () => {
  test('is ignored when the build does not allow it', async () => {
    vi.unstubAllEnvs();
    localStorage.setItem('kioskDeviceCredential', 'cred-abc');
    vi.resetModules();
    vi.doMock('../services/device/kiosk-token', () => ({ getKioskToken: vi.fn().mockResolvedValue('tok-live') }));
    const { default: freshRides } = await import('../services/transport/rides');
    const fetchMock = reply(200, { id: 'ride-1' });
    vi.stubGlobal('fetch', fetchMock);
    await freshRides.requestWalkUp({ firstName: 'Ana', lastName: 'Diaz', phone: '7165550123', dropoff: {}, passengers: 1, language: 'en', idempotencyKey: 'k' });
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer tok-live');
    vi.doUnmock('../services/device/kiosk-token');
  });

  test('with an identity but no token yet, the call is a retryable network error', async () => {
    vi.unstubAllEnvs();
    localStorage.clear();
    vi.resetModules();
    vi.doMock('../services/device/kiosk-token', () => ({ getKioskToken: vi.fn().mockResolvedValue(null) }));
    vi.doMock('../services/device/kiosk-identity', () => ({ hasUsableKioskIdentity: () => true }));
    const { default: freshRides } = await import('../services/transport/rides');
    vi.stubGlobal('fetch', vi.fn());
    await expect(freshRides.requestWalkUp({ firstName: 'A', lastName: 'B', phone: '7165550123', dropoff: {}, language: 'en', idempotencyKey: 'k' }))
      .rejects.toMatchObject({ retryable: true });
    await expect(freshRides.lookupWalkUp({ idempotencyKey: 'k' })).rejects.toMatchObject({ retryable: true });
    expect(fetch).not.toHaveBeenCalled();
    vi.doUnmock('../services/device/kiosk-token');
    vi.doUnmock('../services/device/kiosk-identity');
  });

  test('a sign-in that is slower than 8 seconds is a retryable error and sends no ride request', async () => {
    vi.useFakeTimers();
    try {
      vi.unstubAllEnvs();
      localStorage.clear();
      vi.resetModules();
      vi.doMock('../services/device/kiosk-token', () => ({ getKioskToken: vi.fn(() => new Promise(() => {})) }));
      vi.doMock('../services/device/kiosk-identity', () => ({ hasUsableKioskIdentity: () => true }));
      const { default: freshRides } = await import('../services/transport/rides');
      vi.stubGlobal('fetch', vi.fn());
      const book = freshRides.requestWalkUp({ firstName: 'A', lastName: 'B', phone: '7165550123', dropoff: {}, language: 'en', idempotencyKey: 'k' });
      const look = freshRides.lookupWalkUp({ idempotencyKey: 'k' });
      const bookResult = expect(book).rejects.toMatchObject({ retryable: true });
      const lookResult = expect(look).rejects.toMatchObject({ retryable: true });
      await vi.advanceTimersByTimeAsync(8001);
      await bookResult;
      await lookResult;
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      vi.doUnmock('../services/device/kiosk-token');
      vi.doUnmock('../services/device/kiosk-identity');
    }
  });

  test('a held token is used without any sign-in call', async () => {
    vi.unstubAllEnvs();
    localStorage.clear();
    vi.resetModules();
    const getKioskToken = vi.fn().mockResolvedValue('held-tok');
    vi.doMock('../services/device/kiosk-token', () => ({ getKioskToken }));
    vi.doMock('../services/device/kiosk-identity', () => ({ hasUsableKioskIdentity: () => true }));
    const { default: freshRides } = await import('../services/transport/rides');
    const fetchSpy = reply(200, { id: 'r1' });
    vi.stubGlobal('fetch', fetchSpy);
    await freshRides.requestWalkUp({ firstName: 'A', lastName: 'B', phone: '7165550123', dropoff: {}, language: 'en', idempotencyKey: 'k' });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0][0]).toContain('/kiosk/request');
    expect(fetchSpy.mock.calls[0][1].headers.Authorization).toBe('Bearer held-tok');
    vi.doUnmock('../services/device/kiosk-token');
    vi.doUnmock('../services/device/kiosk-identity');
  });
});
