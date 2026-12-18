// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from 'vitest';

import { recoverMessage } from '../models/recoverMessage';
import authentication from '../services/transport/authentication';
import genLocales from '../models/locales';

vi.mock('../config', () => ({
  default: {
    SERVICES: { auth: { url: 'https://auth.example.test', xApiKey: 'k' } },
    VERIFY: { SID: 'sid', CHANNEL_CONFIGURATION: 'cc' },
  },
}));

const EMAIL_ONLY = 'For your safety, this account can get a reset code only by email.';
const TOO_MANY = 'Too many codes were sent to this phone. Please try again later.';

const t = key => `t:${key}`;
const err = (status, message) => Object.assign(new Error(message), { status });

describe('recoverMessage', () => {
  test('shows the service words in English', () => {
    expect(recoverMessage(t, 'en', err(403, EMAIL_ONLY), 'send')).toBe(EMAIL_ONLY);
    expect(recoverMessage(t, 'en', err(429, TOO_MANY), 'send')).toBe(TOO_MANY);
    expect(recoverMessage(t, 'en', err(503, 'Please try again soon.'), 'send')).toBe('Please try again soon.');
  });

  test('uses the app words when there are none', () => {
    expect(recoverMessage(t, 'en', err(503, ''), 'send')).toBe('t:errors.recover');
    expect(recoverMessage(t, 'en', err(503, 'Unknown error'), 'send')).toBe('t:errors.recover');
    expect(recoverMessage(t, 'en', new TypeError('Failed to fetch'), 'send')).toBe('t:errors.recover');
    expect(recoverMessage(t, 'en', undefined, 'reset')).toBe('t:errors.reset');
    expect(recoverMessage(t, 'en', 'Unknown error', 'send')).toBe('t:errors.recover');
  });

  test('maps the known answers in Spanish', () => {
    expect(recoverMessage(t, 'es', err(403, EMAIL_ONLY), 'send')).toBe('t:errors.recoverEmailOnly');
    expect(recoverMessage(t, 'es', err(429, TOO_MANY), 'send')).toBe('t:errors.recoverTooMany');
    expect(recoverMessage(t, 'es', err(429, 'Too many requests. Please try again in 60 seconds.'), 'send')).toBe('t:errors.recoverTooMany');
  });

  test('uses the Spanish app words for an unknown answer', () => {
    expect(recoverMessage(t, 'es', err(503, 'The service is busy.'), 'send')).toBe('t:errors.recover');
    expect(recoverMessage(t, 'es', err(503, 'The service is busy.'), 'reset')).toBe('t:errors.reset');
  });

  test('has the new words in both languages', () => {
    const text = JSON.stringify(genLocales().errors);
    expect(text).toContain('recoverEmailOnly');
    expect(text).toContain('recoverTooMany');
    expect(genLocales().errors.es.reset).toBeTruthy();
    expect(genLocales().errors.es.recoverEmailOnly).toContain('correo electrónico');
  });
});

describe('recover and reset answers', () => {
  const useBody = (status, body) => {
    global.fetch = vi.fn(async () => ({ status, json: async () => body }));
  };
  const caught = p => p.then(() => null, e => e);
  afterEach(() => { vi.restoreAllMocks(); });

  test('recover keeps the status and the words of a 403', async () => {
    useBody(403, { error: { code: 403, reason: 'Forbidden', message: EMAIL_ONLY } });
    const e = await caught(authentication.recover('a@example.invalid', 'sms'));
    expect(e.status).toBe(403);
    expect(e.message).toBe(EMAIL_ONLY);
  });

  test('recover reads a top level message and a reason', async () => {
    useBody(429, { message: TOO_MANY });
    expect((await caught(authentication.recover('a@example.invalid', 'sms'))).message).toBe(TOO_MANY);
    useBody(503, { error: { reason: 'Service Unavailable' } });
    const e = await caught(authentication.recover('a@example.invalid', 'sms'));
    expect(e).toMatchObject({ status: 503, message: 'Service Unavailable' });
  });

  test('recover keeps the status when the body is not JSON', async () => {
    global.fetch = vi.fn(async () => ({ status: 503, json: async () => { throw new Error('bad'); } }));
    expect((await caught(authentication.recover('a@example.invalid', 'sms'))).status).toBe(503);
  });

  test('reset keeps the words of a 403 and a 429', async () => {
    useBody(403, { error: { message: EMAIL_ONLY } });
    expect(await caught(authentication.reset('a@example.invalid', '123456', 'NewPass12')))
      .toMatchObject({ status: 403, message: EMAIL_ONLY });
    useBody(429, { message: TOO_MANY });
    expect(await caught(authentication.reset('a@example.invalid', '123456', 'NewPass12')))
      .toMatchObject({ status: 429, message: TOO_MANY });
  });

  test('reset still reads 400 as a bad code', async () => {
    useBody(400, { error: { message: 'whatever' } });
    expect(await caught(authentication.reset('a@example.invalid', '123456', 'NewPass12')))
      .toMatchObject({ status: 400, message: 'Invalid or expired verification code' });
  });
});
