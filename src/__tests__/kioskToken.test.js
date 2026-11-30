import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const records = new Map();
const deleteRecord = vi.fn(async (id) => { records.delete(id); });
const saveRecord = vi.fn(async (id, value) => { records.set(id, value); });
let keyPair;
const loadKeyPair = vi.fn(async () => keyPair);

vi.mock('../services/device/kiosk-key-storage', () => ({
  loadKioskRecord: async (id) => (records.has(id) ? records.get(id) : null),
  saveKioskRecord: (...a) => saveRecord(...a),
  deleteKioskRecord: (...a) => deleteRecord(...a),
  loadKioskKeyPair: (...a) => loadKeyPair(...a),
  storeKioskKeyPair: async (p) => p,
}));

import { generateKioskKeyPair } from '../services/device/kiosk-crypto';
import { forgetKioskIdentityState, getKioskIdentityState, markKioskRemoved, saveKioskIdentity } from '../services/device/kiosk-identity';
import { forgetHeldKioskToken, getKioskToken, kioskTokenRefreshDone, waitAfterFailures, warmKioskToken, recheckRemovedKiosk } from '../services/device/kiosk-token';

const identity = { deviceId: 'dev-1', organizationId: 'o1', locationId: 's1', label: 'Clinic lobby', installId: 'i1' };
const NOW = Date.parse('2026-12-01T12:00:00Z');
const b64url = (bytes) => Buffer.from(bytes).toString('base64url');
const nonceBytes = new Uint8Array(32).map((_, i) => i + 1);
const nonce = b64url(nonceBytes);
const isoIn = (ms) => new Date(Date.now() + ms).toISOString();

const json = (status, body) => ({ status, json: async () => body });
const challengeOk = () => json(200, { nonce, expiresAt: isoIn(60000) });
const tokenOk = (token, ms = 15 * 60 * 1000) => json(200, { token, expiresAt: isoIn(ms) });

let fetchMock;
let script;
const urlsOf = () => fetchMock.mock.calls.map(c => c[0]);

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubGlobal('crypto', webcrypto);
  records.clear();
  saveRecord.mockClear();
  deleteRecord.mockClear();
  keyPair = await generateKioskKeyPair();
  await forgetKioskIdentityState();
  await saveKioskIdentity(identity);
  deleteRecord.mockClear();
  saveRecord.mockClear();
  forgetHeldKioskToken();
  script = [];
  fetchMock = vi.fn(async () => {
    const next = script.shift();
    if (next instanceof Error) throw next;
    if (!next) throw new TypeError('Failed to fetch');
    return next;
  });
  vi.stubGlobal('fetch', fetchMock);
  globalThis.localStorage = { setItem: vi.fn(), getItem: vi.fn(() => null), removeItem: vi.fn() };
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete globalThis.localStorage;
});

describe('getKioskToken', () => {
  test('asks for a challenge, signs the nonce bytes, and returns the token', async () => {
    script.push(challengeOk(), tokenOk('tok-1'));
    expect(await getKioskToken()).toBe('tok-1');

    expect(urlsOf()).toEqual([
      'https://auth.etch.app/device/token/challenge',
      'https://auth.etch.app/device/token',
    ]);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ deviceId: 'dev-1' });
    expect(fetchMock.mock.calls[1][1].headers).toEqual({ 'Content-Type': 'application/json' });
    const sent = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(Object.keys(sent).sort()).toEqual(['deviceId', 'nonce', 'signature']);
    expect(sent.deviceId).toBe('dev-1');
    expect(sent.nonce).toBe(nonce);
  });

  test('the signature is base64url of 64 raw bytes and verifies against the public key', async () => {
    script.push(challengeOk(), tokenOk('tok-1'));
    await getKioskToken();
    const { signature } = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(signature).toMatch(/^[A-Za-z0-9_-]+$/);
    const raw = Buffer.from(signature, 'base64url');
    expect(raw.length).toBe(64);
    const ok = await webcrypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' }, keyPair.publicKey, raw, nonceBytes
    );
    expect(ok).toBe(true);
  });

  test('keeps the token in memory and does not ask again while it has more than 2 minutes left', async () => {
    script.push(challengeOk(), tokenOk('tok-1'));
    expect(await getKioskToken()).toBe('tok-1');
    vi.setSystemTime(NOW + 10 * 60 * 1000);
    expect(await getKioskToken()).toBe('tok-1');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test('refreshes when less than 2 minutes remain', async () => {
    script.push(challengeOk(), tokenOk('tok-1'), challengeOk(), tokenOk('tok-2'));
    await getKioskToken();
    vi.setSystemTime(NOW + 13.5 * 60 * 1000);
    // The held token is still good, so the caller gets it at once and the refresh runs behind.
    expect(await getKioskToken()).toBe('tok-1');
    await kioskTokenRefreshDone();
    expect(await getKioskToken()).toBe('tok-2');
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  test('a failed refresh keeps the held token and the identity, and waits 5 s then 10 s', async () => {
    script.push(challengeOk(), tokenOk('tok-1'));
    await getKioskToken();
    vi.setSystemTime(NOW + 14 * 60 * 1000);

    script.push(new TypeError('Failed to fetch'));
    expect(await getKioskToken()).toBe('tok-1');
    await kioskTokenRefreshDone();
    expect(fetchMock).toHaveBeenCalledTimes(3);

    // Inside the wait there is no new request.
    vi.setSystemTime(NOW + 14 * 60 * 1000 + 4000);
    expect(await getKioskToken()).toBe('tok-1');
    expect(fetchMock).toHaveBeenCalledTimes(3);

    // After 5 s it tries again and fails again, so the wait doubles to 10 s.
    vi.setSystemTime(NOW + 14 * 60 * 1000 + 5100);
    script.push(json(503, { code: 'DOWN' }));
    expect(await getKioskToken()).toBe('tok-1');
    await kioskTokenRefreshDone();
    expect(fetchMock).toHaveBeenCalledTimes(4);
    vi.setSystemTime(NOW + 14 * 60 * 1000 + 5100 + 9000);
    await getKioskToken();
    expect(fetchMock).toHaveBeenCalledTimes(4);
    vi.setSystemTime(NOW + 14 * 60 * 1000 + 5100 + 10100);
    script.push(challengeOk(), tokenOk('tok-2'));
    expect(await getKioskToken()).toBe('tok-1');
    await kioskTokenRefreshDone();
    expect(await getKioskToken()).toBe('tok-2');

    expect(getKioskIdentityState()).toMatchObject({ identity, removed: false });
    expect(deleteRecord).not.toHaveBeenCalled();
  });

  test('the wait doubles from 5 s and never grows past 60 s', () => {
    expect([1, 2, 3, 4, 5, 6, 20].map(waitAfterFailures)).toEqual([5000, 10000, 20000, 40000, 60000, 60000, 60000]);
  });

  test('with no held token it returns null on a network error and keeps the identity', async () => {
    script.push(new TypeError('Failed to fetch'));
    expect(await getKioskToken()).toBeNull();
    expect(getKioskIdentityState()).toMatchObject({ identity, removed: false });
    expect(deleteRecord).not.toHaveBeenCalled();
    script.push(challengeOk(), json(500, {}));
    expect(await getKioskToken()).toBeNull();
    expect(getKioskIdentityState().removed).toBe(false);
    expect(deleteRecord).not.toHaveBeenCalled();
  });

  test('an invalid challenge gets one new challenge', async () => {
    script.push(challengeOk(), json(401, { code: 'INVALID_CHALLENGE' }), challengeOk(), tokenOk('tok-3'));
    expect(await getKioskToken()).toBe('tok-3');
    expect(urlsOf().filter(u => u.endsWith('/challenge'))).toHaveLength(2);
  });

  test('a second invalid challenge is a failed try, not a removal', async () => {
    script.push(challengeOk(), json(401, { code: 'INVALID_CHALLENGE' }), challengeOk(), json(401, { code: 'INVALID_CHALLENGE' }));
    expect(await getKioskToken()).toBeNull();
    expect(getKioskIdentityState().removed).toBe(false);
  });

  test('403 DEVICE_REVOKED means removed; the held token is dropped and the key pair and identity are kept', async () => {
    script.push(challengeOk(), tokenOk('tok-1'));
    await getKioskToken();
    vi.setSystemTime(NOW + 14 * 60 * 1000);
    script.push(json(403, { code: 'DEVICE_REVOKED' }));
    await getKioskToken();
    await kioskTokenRefreshDone();
    expect(await getKioskToken()).toBeNull();
    expect(getKioskIdentityState()).toMatchObject({ removed: true, identity });
    expect(deleteRecord).not.toHaveBeenCalled();
    expect(records.get('identity')).toEqual(identity);
    expect(keyPair.privateKey).toBeDefined();
  });

  test('a 404 DEVICE_NOT_FOUND repeated on a fresh challenge means removed', async () => {
    script.push(json(404, { code: 'DEVICE_NOT_FOUND' }), json(404, { code: 'DEVICE_NOT_FOUND' }));
    expect(await getKioskToken()).toBeNull();
    expect(getKioskIdentityState().removed).toBe(true);
    expect(deleteRecord).not.toHaveBeenCalled();
  });

  test('a single 404 that goes away on the fresh challenge is not a removal', async () => {
    script.push(json(404, { code: 'DEVICE_NOT_FOUND' }), challengeOk(), tokenOk('tok-4'));
    expect(await getKioskToken()).toBe('tok-4');
    expect(getKioskIdentityState().removed).toBe(false);
  });

  test('with no identity it asks for nothing', async () => {
    await forgetKioskIdentityState();
    expect(await getKioskToken()).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('the token is never written to storage or logged', async () => {
    const spies = ['log', 'info', 'warn', 'error', 'debug'].map(n => vi.spyOn(console, n).mockImplementation(() => {}));
    script.push(challengeOk(), tokenOk('secret-token-value'));
    await getKioskToken();
    script.push(new TypeError('Failed to fetch'));
    vi.setSystemTime(NOW + 14 * 60 * 1000);
    await getKioskToken();
    await kioskTokenRefreshDone();
    expect(globalThis.localStorage.setItem).not.toHaveBeenCalled();
    expect(JSON.stringify([...records.values()])).not.toContain('secret-token-value');
    expect(JSON.stringify(saveRecord.mock.calls)).not.toContain('secret-token-value');
    expect(JSON.stringify(spies.flatMap(s => s.mock.calls))).not.toContain('secret-token-value');
    spies.forEach(s => s.mockRestore());
  });

  test('a held token that is still good is returned at once while the refresh is slow', async () => {
    script.push(challengeOk(), tokenOk('tok-1'));
    await getKioskToken();
    vi.setSystemTime(NOW + 14 * 60 * 1000);
    fetchMock.mockImplementation(() => new Promise(() => {}));
    const started = Date.now();
    expect(await getKioskToken()).toBe('tok-1');
    expect(Date.now()).toBe(started);
  });

  test('a sign-in call that never answers is cut off after 10 seconds', async () => {
    fetchMock.mockImplementation((url, options) => new Promise((resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(new TypeError('aborted')));
    }));
    const pending = getKioskToken();
    await vi.advanceTimersByTimeAsync(10100);
    expect(await pending).toBeNull();
    expect(getKioskIdentityState()).toMatchObject({ identity, removed: false });
  });

  test('a refresh that finishes after a new setup does not mark the new identity removed', async () => {
    script.push(challengeOk(), tokenOk('tok-1'));
    await getKioskToken();
    vi.setSystemTime(NOW + 14 * 60 * 1000);
    let answer;
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    await getKioskToken();
    await saveKioskIdentity({ ...identity, deviceId: 'dev-2' });
    answer(json(403, { code: 'DEVICE_REVOKED' }));
    await kioskTokenRefreshDone();
    expect(getKioskIdentityState()).toMatchObject({ removed: false });
  });
});

describe('warmKioskToken', () => {
  test('fetches a token in the background so the next call needs no sign-in', async () => {
    script.push(challengeOk(), tokenOk('tok-warm'));
    await warmKioskToken();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(await getKioskToken()).toBe('tok-warm');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test('never throws, even when the sign-in service is down', async () => {
    await expect(warmKioskToken()).resolves.toBeUndefined();
  });

  test('does nothing without an identity', async () => {
    await forgetKioskIdentityState();
    await warmKioskToken();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('recheckRemovedKiosk', () => {
  test('clears removed when the sign-in service now gives a token', async () => {
    markKioskRemoved();
    script.push(challengeOk(), tokenOk('tok-back'));
    expect(await recheckRemovedKiosk()).toBe(true);
    expect(getKioskIdentityState().removed).toBe(false);
    expect(await getKioskToken()).toBe('tok-back');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test('stays removed when the service still says the device was revoked', async () => {
    markKioskRemoved();
    script.push(json(403, { code: 'DEVICE_REVOKED' }));
    expect(await recheckRemovedKiosk()).toBe(false);
    expect(getKioskIdentityState().removed).toBe(true);
  });

  test('stays removed when the service cannot be reached', async () => {
    markKioskRemoved();
    expect(await recheckRemovedKiosk()).toBe(false);
    expect(getKioskIdentityState().removed).toBe(true);
  });

  test('does nothing for a kiosk that is not removed', async () => {
    expect(await recheckRemovedKiosk()).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
