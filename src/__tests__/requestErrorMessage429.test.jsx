// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from 'vitest';

import { requestErrorMessage } from '../components/VerticalTripPlan/ShuttleSummonModal';
import rides from '../services/transport/rides';

const t = (key, options) => `t:${key}${options?.phone ? `:${options.phone}` : ''}`;

const WAIT_SENTENCE = 'Too many tries. Please wait, then try again.';
const CALL_SENTENCE = 'Too many tries. Please call the office to book your ride.';

const tooMany = (message, retryAfterSeconds) =>
  Object.assign(new Error(message), { status: 429, retryAfterSeconds });

describe('requestErrorMessage for a 429 answer', () => {
  test('shows the short lock sentence from the server', () => {
    expect(requestErrorMessage(t, tooMany(WAIT_SENTENCE, 900))).toBe(WAIT_SENTENCE);
  });

  test('shows the day or month sentence from the server', () => {
    expect(requestErrorMessage(t, tooMany(CALL_SENTENCE, 40000))).toBe(CALL_SENTENCE);
  });

  test('without a message and a long wait, says to call the office', () => {
    expect(requestErrorMessage(t, tooMany(undefined, 40000))).toBe('t:tripWizard.popUpCallOffice');
    expect(requestErrorMessage(t, tooMany('  ', 3601))).toBe('t:tripWizard.popUpCallOffice');
  });

  test('without a message and a long wait, adds the office phone when there is one', () => {
    expect(requestErrorMessage(t, tooMany(undefined, 40000), { officePhone: '716-555-0100' }))
      .toBe('t:tripWizard.popUpCallOfficePhone:716-555-0100');
  });

  test('without a message and a short wait, says to wait', () => {
    expect(requestErrorMessage(t, tooMany(undefined, 900))).toBe('t:tripWizard.popUpTooManyTries');
    expect(requestErrorMessage(t, tooMany(undefined, 3600))).toBe('t:tripWizard.popUpTooManyTries');
    expect(requestErrorMessage(t, tooMany(undefined, undefined))).toBe('t:tripWizard.popUpTooManyTries');
  });

  test('in Spanish, translates the two known server sentences', () => {
    expect(requestErrorMessage(t, tooMany(WAIT_SENTENCE, 900), { language: 'es' }))
      .toBe('t:tripWizard.popUpServerWait');
    expect(requestErrorMessage(t, tooMany(CALL_SENTENCE, 40000), { language: 'es' }))
      .toBe('t:tripWizard.popUpServerCallOffice');
  });

  test('in Spanish, uses Spanish fallbacks and never shows other English text', () => {
    expect(requestErrorMessage(t, tooMany('Something else in English', 900), { language: 'es' }))
      .toBe('t:tripWizard.popUpTooManyTries');
    expect(requestErrorMessage(t, tooMany(undefined, 40000), { language: 'es' }))
      .toBe('t:tripWizard.popUpCallOffice');
    expect(requestErrorMessage(t, tooMany(undefined, 40000), { language: 'es', officePhone: '716-555-0100' }))
      .toBe('t:tripWizard.popUpCallOfficePhone:716-555-0100');
  });

  test('has every new text in both languages', async () => {
    const { default: genLocales } = await import('../models/locales');
    const wizard = genLocales().tripWizard;
    ['popUpCallOffice', 'popUpCallOfficePhone', 'popUpServerWait', 'popUpServerCallOffice'].forEach((key) => {
      expect(wizard.en[key]).toBeTruthy();
      expect(wizard.es[key]).toBeTruthy();
    });
    expect(wizard.en.popUpCallOfficePhone).toContain('%{phone}');
    expect(wizard.es.popUpCallOfficePhone).toContain('%{phone}');
  });
});

describe('rides.request on a 429 answer', () => {
  afterEach(() => vi.unstubAllGlobals());

  const answer = (body, headers = {}) => vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    status: 429,
    headers: { get: (name) => headers[name] ?? null },
    json: async () => body,
  }));

  test('keeps the server message and the wait from the body', async () => {
    answer({ error: { code: 429, message: CALL_SENTENCE, retryAfterSeconds: 40000 } });
    await expect(rides.request('org', 'now', 'depart', {}, {}, null, 1, '7165550100', '1234', 'k'))
      .rejects.toMatchObject({ status: 429, message: CALL_SENTENCE, retryAfterSeconds: 40000 });
  });

  test('falls back to the Retry-After header', async () => {
    answer(null, { 'Retry-After': '900' });
    await expect(rides.request('org', 'now', 'depart', {}, {}, null, 1, '7165550100', '1234', 'k'))
      .rejects.toMatchObject({ status: 429, retryAfterSeconds: 900 });
  });
});
