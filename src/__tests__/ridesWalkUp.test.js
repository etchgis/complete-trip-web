// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import rides from '../services/transport/rides';
import config from '../config';

const call = (email = '') =>
  rides.requestWalkUp({
    firstName: 'Ana',
    lastName: 'Diaz',
    phone: '+17165550123',
    email,
    dropoff: { title: 'x' },
    passengers: 1,
    language: 'en',
    idempotencyKey: 'key-1',
  });

const bookingPayload = {
  firstName: 'Ana',
  lastName: 'Diaz',
  phone: '+17165550123',
  dropoff: { title: 'x' },
  passengers: 1,
  language: 'en',
};

const reply = (status, body) => vi.fn().mockResolvedValue({ status, json: async () => body });

beforeEach(() => localStorage.setItem('kioskDeviceCredential', 'cred-abc'));
afterEach(() => {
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
    await rides.requestWalkUp({ firstName: 'Ana', phone: '+17165550123' });
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).not.toHaveProperty('email');
  });

  test('429 maps to TRY_LATER and 401 to DEVICE_NOT_TRUSTED', async () => {
    vi.stubGlobal('fetch', reply(429, {}));
    await expect(call()).rejects.toMatchObject({ status: 429, code: 'TRY_LATER' });
    vi.stubGlobal('fetch', reply(401, {}));
    await expect(call()).rejects.toMatchObject({ status: 401, code: 'DEVICE_NOT_TRUSTED' });
  });

  test('409 gate refusal is final and a plain 409 is retryable', async () => {
    vi.stubGlobal('fetch', reply(409, { code: 'SERVICE_CLOSED', message: 'closed' }));
    await expect(call()).rejects.toMatchObject({ code: 'SERVICE_CLOSED', retryable: false, message: 'closed' });
    vi.stubGlobal('fetch', reply(409, {}));
    await expect(call()).rejects.toMatchObject({ status: 409, retryable: true });
  });

  test('preserves the server code on a 422 refusal', async () => {
    vi.stubGlobal('fetch', reply(422, { code: 'KEY_REUSED', message: 'key reused' }));
    await expect(call()).rejects.toMatchObject({ status: 422, code: 'KEY_REUSED', retryable: false });
  });

  test('preserves KEY_REUSED on a 409 response', async () => {
    vi.stubGlobal('fetch', reply(409, { code: 'KEY_REUSED' }));
    await expect(call()).rejects.toMatchObject({ status: 409, code: 'KEY_REUSED', retryable: false });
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
