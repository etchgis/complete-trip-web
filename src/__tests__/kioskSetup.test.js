// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import config from '../config';
import {
  ALLOWED_CODE_CHARS,
  filterCodeInput,
  formatCode,
  getKioskPickupLine,
  normalizeCode,
  cleanViewport,
  redeemKioskCode,
} from '../services/device/kiosk-setup';

const jwk = { kty: 'EC', crv: 'P-256', x: 'x-value', y: 'y-value' };
const reply = (status, body, headers = {}) => vi.fn().mockResolvedValue({ status, json: async () => body, headers: { get: (n) => headers[n] ?? null } });
const args = (overrides = {}) => ({
  code: 'abcd-efgh',
  publicKeyJwk: jwk,
  installId: 'install-1',
  viewport: { width: 800, height: 1280, devicePixelRatio: 2 },
  ...overrides,
});

afterEach(() => vi.unstubAllGlobals());

describe('code input', () => {
  test('there are exactly 31 allowed characters', () => {
    expect(ALLOWED_CODE_CHARS).toBe('23456789ABCDEFGHJKMNPQRSTUVWXYZ');
    expect(ALLOWED_CODE_CHARS).toHaveLength(31);
  });

  test('the filter keeps allowed characters, uppercases, and silently drops the rest', () => {
    expect(filterCodeInput('ab-cd 0o1il efgh')).toBe('ABCDEFGH');
    expect(filterCodeInput('abcd!@#$efgh')).toBe('ABCDEFGH');
  });

  test('the filter stops at 8 characters', () => {
    expect(filterCodeInput('ABCDEFGHJK')).toBe('ABCDEFGH');
  });

  test('every allowed character passes and every look-alike is dropped', () => {
    expect(filterCodeInput('23456789ABCDEFGHJKMNPQRSTUVWXYZ'.slice(0, 8))).toBe('23456789');
    expect(filterCodeInput('01OILoil')).toBe('');
  });

  test('the field shows XXXX-XXXX as it is typed', () => {
    expect(formatCode('')).toBe('');
    expect(formatCode('ABC')).toBe('ABC');
    expect(formatCode('ABCD')).toBe('ABCD');
    expect(formatCode('ABCDE')).toBe('ABCD-E');
    expect(formatCode('ABCDEFGH')).toBe('ABCD-EFGH');
  });

  test('the sent code is uppercase with spaces and dashes removed', () => {
    expect(normalizeCode('abcd efgh')).toBe('ABCDEFGH');
    expect(normalizeCode(' ab-cd  ef-gh ')).toBe('ABCDEFGH');
  });
});

describe('redeemKioskCode request', () => {
  test('posts the exact body to the sign-in service with only a Content-Type header', async () => {
    vi.stubGlobal('navigator', { userAgent: 'U'.repeat(300) });
    const fetchMock = reply(200, { deviceId: 'd1', organizationId: 'o1', locationId: 's1', label: 'Clinic lobby' });
    vi.stubGlobal('fetch', fetchMock);

    const result = await redeemKioskCode(args());

    expect(result).toEqual({ ok: true, deviceId: 'd1', organizationId: 'o1', locationId: 's1', label: 'Clinic lobby' });
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe('https://auth.etch.app/device/redeem-kiosk-code');
    expect(options.method).toBe('POST');
    expect(options.headers).toEqual({ 'Content-Type': 'application/json' });
    const body = JSON.parse(options.body);
    expect(body.code).toBe('ABCDEFGH');
    expect(body.publicKeyJwk).toEqual(jwk);
    expect(body.installId).toBe('install-1');
    expect(body.platform).toBe('web');
    expect(body.model).toBe('U'.repeat(128));
    expect(body.viewport).toEqual({ width: 800, height: 1280, devicePixelRatio: 2 });
    expect(Object.keys(body).sort()).toEqual(
      ['code', 'installId', 'model', 'platform', 'publicKeyJwk', 'viewport'].concat(
        'appVersion' in body ? ['appVersion'] : []
      ).sort()
    );
    if ('appVersion' in body) expect(body.appVersion.length).toBeLessThanOrEqual(64);
  });

  test('the sign-in service address is the same for every build', () => {
    expect(config.SERVICES.signin.url).toBe('https://auth.etch.app');
  });

  test('the code is never passed to a log call', async () => {
    const spies = ['log', 'info', 'warn', 'error', 'debug'].map(name => vi.spyOn(console, name).mockImplementation(() => {}));
    vi.stubGlobal('fetch', reply(401, { code: 'INVALID_CODE' }));
    await redeemKioskCode(args());
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await redeemKioskCode(args());
    const logged = JSON.stringify(spies.flatMap(s => s.mock.calls));
    expect(logged).not.toContain('ABCDEFGH');
    expect(logged).not.toContain('abcd');
    spies.forEach(s => s.mockRestore());
  });

  test('the pickup line comes from the kiosk definition', () => {
    expect(getKioskPickupLine({ pickupDescription: 'Front door' })).toBe('Front door');
    expect(getKioskPickupLine(null)).toBe('');
  });
});

describe('redeemKioskCode answers', () => {
  test('an answer with no location id is accepted with a null location', async () => {
    vi.stubGlobal('fetch', reply(200, { deviceId: 'd1', organizationId: 'o1', label: 'Library kiosk' }));
    expect(await redeemKioskCode(args())).toEqual({ ok: true, deviceId: 'd1', organizationId: 'o1', locationId: null, label: 'Library kiosk' });
  });

  const cases = [
    [400, { code: 'BAD_REQUEST' }, 'invalid'],
    [400, { error: { code: 'BAD_REQUEST' } }, 'invalid'],
    [401, { code: 'INVALID_CODE' }, 'invalid'],
    [401, { error: { code: 'INVALID_CODE' } }, 'invalid'],
    [410, { code: 'CODE_USED' }, 'used'],
    [410, { error: { code: 'CODE_USED' } }, 'used'],
    [410, { code: 'CODE_EXPIRED' }, 'expired'],
    [410, { error: { code: 'CODE_EXPIRED' } }, 'expired'],
    [410, { code: 'CODE_CANCELED' }, 'canceled'],
    [410, { error: { code: 'CODE_CANCELED' } }, 'canceled'],
    [410, { error: { code: 'SOMETHING' } }, 'invalid'],
    [429, { code: 'TOO_MANY_TRIES' }, 'tooMany'],
    [429, { error: { code: 'TOO_MANY_TRIES' } }, 'tooMany'],
    [503, { code: 'SETUP_PAUSED' }, 'paused'],
    [503, { error: { code: 'SETUP_PAUSED' } }, 'paused'],
    [503, { error: { code: 'DISABLED' } }, 'paused'],
    [503, null, 'network'],
    [503, { message: 'Service Unavailable' }, 'network'],
  ];
  test.each(cases)('HTTP %i %j is %s', async (status, body, kind) => {
    vi.stubGlobal('fetch', reply(status, body));
    expect(await redeemKioskCode(args())).toEqual({ ok: false, kind });
  });

  test('a network failure is network', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    expect(await redeemKioskCode(args())).toEqual({ ok: false, kind: 'network' });
  });

  test('a 502 or an unreadable 200 is treated as a network problem so the same request is retried', async () => {
    vi.stubGlobal('fetch', reply(502, null));
    expect(await redeemKioskCode(args())).toEqual({ ok: false, kind: 'network' });
    vi.stubGlobal('fetch', reply(200, { nothing: true }));
    expect(await redeemKioskCode(args())).toEqual({ ok: false, kind: 'network' });
  });

  test('an unknown 410 reads as a code that is not right', async () => {
    vi.stubGlobal('fetch', reply(410, { code: 'SOMETHING' }));
    expect(await redeemKioskCode(args())).toEqual({ ok: false, kind: 'invalid' });
  });
});

describe('viewport', () => {
  test('rounds width and height and keeps the ratio', () => {
    expect(cleanViewport(799.6, 1280.2, 2)).toEqual({ width: 800, height: 1280, devicePixelRatio: 2 });
  });

  test.each([[0, 1280, 2], [800, 10001, 2], [800, 1280, 0.4], [800, 1280, 9], [NaN, 1280, 2]])(
    'is left out when it is outside the contract range (%s, %s, %s)', (w, h, d) => {
      expect(cleanViewport(w, h, d)).toBeNull();
    });

  test('the request has no viewport field when there is none', async () => {
    const fetchMock = reply(200, { deviceId: 'd1', organizationId: 'o1', label: 'Library kiosk' });
    vi.stubGlobal('fetch', fetchMock);
    await redeemKioskCode(args({ viewport: null }));
    expect('viewport' in JSON.parse(fetchMock.mock.calls[0][1].body)).toBe(false);
  });
});

describe('Retry-After', () => {
  test('a 429 with the header says how long to wait', async () => {
    vi.stubGlobal('fetch', reply(429, { code: 'TOO_MANY_TRIES' }, { 'Retry-After': '42' }));
    expect(await redeemKioskCode(args())).toEqual({ ok: false, kind: 'tooMany', retryAfterMs: 42000 });
  });
});
