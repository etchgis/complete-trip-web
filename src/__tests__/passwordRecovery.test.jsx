// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ChakraProvider, DarkMode } from '@chakra-ui/react';
import config from '../config';
import genLocales from '../models/locales';
import { LoginRegister } from '../components/LoginRegister/LoginRegister';

vi.mock('../config', () => ({ default: {
  CALL_CENTER_PHONE: { display: '555-555-0123', tel: '+15555550123' },
  SERVICES: { auth: { url: '/auth' } }, VERIFY: { SID: 'test' },
} }));
vi.mock('../components/Shared/VerifyPin', () => ({ VerifyPin: () => null }));
vi.mock('../services/transport', async () => ({
  authentication: (await import('../services/transport/authentication')).default,
}));
const auth = { setError: vi.fn(), auth: vi.fn(), setInTransaction: vi.fn(), setErrorToastMessage: vi.fn() };
vi.mock('../context/RootStore', () => ({
  useStore: () => ({ authentication: auth, uiStore: {} }),
}));
const testContacts = config.CALL_CENTER_PHONE;
const translations = genLocales().forgotPassword;
let words = translations.en;
vi.mock('../models/useTranslation', () => ({ default: () => ({
  t: (key, options) => key.startsWith('forgotPassword.')
    ? words[key.split('.')[1]]?.replace('%{phone}', options?.phone) : key,
}) }));

afterEach(() => {
  cleanup();
  config.CALL_CENTER_PHONE = testContacts;
  words = translations.en;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const reply = (status, body) => ({ status, json: async () => body });
const sent = reply(200, { concealed: '***' });
const bodyAt = index => JSON.parse(fetch.mock.calls.at(index)[1].body);

function requestCode(method, dark = false) {
  const form = <LoginRegister />;
  render(<ChakraProvider>{dark ? <DarkMode>{form}</DarkMode> : form}</ChakraProvider>);
  fireEvent.click(screen.getByText('loginWizard.login'));
  fireEvent.click(screen.getByTestId('forgot-password-link'));
  fireEvent.change(document.querySelector('input[type=email]'), { target: { value: 'rider@example.com' } });
  fireEvent.click(screen.getByText(words[method]));
  fireEvent.click(screen.getByText(words.sendCode));
}

async function finishReset(method) {
  await screen.findByText('resetPassword.message');
  const form = document.querySelector('form');
  fireEvent.change(form.querySelector('input'), { target: { value: '012345' } });
  for (const name of ['pass1', 'pass2']) {
    fireEvent.change(form.elements[name], { target: { value: 'Example123!' } });
  }
  fireEvent.submit(form);
  await waitFor(() => expect(auth.auth).toHaveBeenCalled());
  expect(fetch.mock.calls.at(-1)[0]).toBe('/auth/reset');
  const body = bodyAt(-1);
  expect(body.code).toBe('012345');
  expect(body.mfa).toBe(method === 'email' ? undefined : method);
  expect(body.sid).toBe(method === 'email' ? undefined : 'test');
}

test.each(['sms', 'call', 'email'])('resets with the typed %s code after a concealed-only response', async method => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sent));
  requestCode(method);
  expect(bodyAt(0).mfa).toBe(method);
  await finishReset(method);
});

const refused = reply(403, {});
const failed = 'We could not send your code. Please try again, or get your code by email.';

test.each(['initial', 'resend'])('%s phone failure offers a working email reset', async step => {
  const send = vi.fn();
  if (step === 'resend') send.mockResolvedValueOnce(sent);
  vi.stubGlobal('fetch', send.mockResolvedValueOnce(refused).mockResolvedValue(sent));
  requestCode(step === 'initial' ? 'sms' : 'call');
  if (step === 'resend') fireEvent.click(await screen.findByText('resetPassword.resendCode'));
  expect((await screen.findByRole('alert')).textContent).toContain(failed);
  const link = screen.getByRole('link', { name: 'Call your transit agency: 555-555-0123' });
  expect(link.getAttribute('href')).toBe('tel:+15555550123');
  expect(auth.setInTransaction).toHaveBeenLastCalledWith(false);
  fireEvent.click(screen.getByRole('button', { name: 'Email me the code' }));
  expect(bodyAt(-1).mfa).toBe('email');
  await waitFor(() => expect(auth.setInTransaction).toHaveBeenLastCalledWith(false));
  expect(screen.queryByRole('alert')).toBeNull();
  await finishReset('email');
});

test.each(['Twilio error', 'slow response'])('%s shows the send failure and allows email', async cause => {
  const send = vi.fn().mockImplementationOnce(async () => {
    if (cause === 'slow response') {
      await new Promise(resolve => setTimeout(resolve, 30));
      throw new Error('Timeout');
    }
    return reply(503, { error: { message: 'Unavailable' } });
  }).mockResolvedValue(sent);
  vi.stubGlobal('fetch', send);
  requestCode('call');
  expect((await screen.findByRole('alert')).textContent).toContain(failed);
  fireEvent.click(screen.getByText('Email me the code'));
  await finishReset('email');
});

test('Spanish fallback stays readable in dark mode', async () => {
  words = translations.es;
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(refused));
  requestCode('call', true);
  const message = await screen.findByRole('alert');
  expect(message.textContent).toBe('No pudimos enviar su código. Inténtelo de nuevo o reciba su código por correo electrónico.');
  const link = screen.getByRole('link', { name: 'Llame a su agencia de transporte: 555-555-0123' });
  const button = screen.getByRole('button', { name: 'Envíeme el código por correo electrónico' });
  expect(getComputedStyle(message).color).toBe('rgb(26, 26, 26)');
  expect(getComputedStyle(link).color).toBe('rgb(26, 26, 26)');
  // White on #595959 has a contrast ratio of 7:1. Each channel must be at most 89.
  const channels = getComputedStyle(button).backgroundColor.match(/\d+/g).map(Number);
  expect(channels).toHaveLength(3);
  expect(Math.max(...channels)).toBeLessThanOrEqual(89);
  expect(getComputedStyle(button).color).toBe('rgb(255, 255, 255)');
  expect(getComputedStyle(message.parentElement).backgroundColor).toBe('rgb(255, 255, 255)');
  expect(getComputedStyle(message.parentElement).border.toLowerCase()).toBe('2px solid #8a0000');
});

test('a different 403 during a resend uses the general wording', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(sent)
    .mockResolvedValueOnce(reply(403, { reason: 'other' })).mockResolvedValue(sent));
  requestCode('sms');
  fireEvent.click(await screen.findByText('resetPassword.resendCode'));
  expect((await screen.findByRole('alert')).textContent).toContain(failed);
  fireEvent.click(screen.getByText('Email me the code'));
  await waitFor(() => expect(auth.setInTransaction).toHaveBeenLastCalledWith(false));
  expect(screen.queryByRole('alert')).toBeNull();
  await finishReset('email');
});

test('an email failure still shows the usual error', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(refused));
  requestCode('email');
  await waitFor(() => expect(auth.setErrorToastMessage).toHaveBeenCalledWith('errors.recover'));
  expect(screen.queryByText('Email me the code')).toBeNull();
});

test.each(['sms', 'call'])('%s immediately offers email and resets by email', async method => {
  if (method === 'call') words = translations.es;
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sent));
  requestCode(method);
  await screen.findByText('resetPassword.message');
  const message = method === 'call'
    ? '¿No recibió un código? Recíbalo por correo electrónico.'
    : 'Did not get a code? Get it by email.';
  expect(screen.getByText(message)).toBeTruthy();
  await waitFor(() => expect(document.querySelector('[aria-live="polite"]')?.textContent).toContain(words.emailCode));
  expect(screen.getByRole('link').getAttribute('href')).toMatch(/^tel:/);
  fireEvent.click(screen.getByRole('button', { name: words.emailCode }));
  expect(bodyAt(-1).mfa).toBe('email');
  await waitFor(() => expect(auth.setInTransaction).toHaveBeenLastCalledWith(false));
  expect(screen.queryByText(message)).toBeNull();
  const confirmation = method === 'call'
    ? 'Enviamos un código a su correo electrónico.' : 'We sent a code to your email.';
  expect((await screen.findByText(confirmation)).getAttribute('role')).toBe('status');
  await finishReset('email');
});

test.each(['email', 'sms'])('%s without an agency contact', async method => {
  config.CALL_CENTER_PHONE = undefined;
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sent));
  requestCode(method);
  await screen.findByText('resetPassword.message');
  expect(screen.queryByText('We sent a code to your email.')).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
  expect(Boolean(screen.queryByText(words.emailCode))).toBe(method === 'sms');
});

test.each(['initial', 'resend', 'email'])('%s retry clears the alert while the send is pending', async step => {
  const send = vi.fn();
  if (step === 'resend') send.mockResolvedValueOnce(sent);
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  vi.stubGlobal('fetch', send.mockResolvedValueOnce(refused).mockReturnValueOnce(pending));
  requestCode('sms');
  if (step === 'resend') fireEvent.click(await screen.findByText('resetPassword.resendCode'));
  const original = await screen.findByRole('alert');
  expect(original.textContent).toBe(failed);
  const retry = { initial: words.sendCode, resend: 'resetPassword.resendCode', email: words.emailCode };
  fireEvent.click(screen.getByText(retry[step]));
  expect(bodyAt(-1).mfa).toBe(step === 'email' ? 'email' : 'sms');
  expect(screen.queryByRole('alert')).toBeNull();
  finish(refused);
  if (step === 'email') {
    await waitFor(() => expect(auth.setErrorToastMessage).toHaveBeenCalledWith('errors.recover'));
    expect(screen.queryByText('We sent a code to your email.')).toBeNull();
  } else {
    const repeated = await screen.findByRole('alert');
    expect(repeated.textContent).toBe(failed);
    expect(repeated).not.toBe(original);
  }
});

test('email after a phone failure confirms once and clears as soon as a resend starts', async () => {
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(refused).mockResolvedValueOnce(sent).mockReturnValueOnce(pending));
  requestCode('call', true);
  fireEvent.click(await screen.findByText(words.emailCode));
  const confirmation = 'We sent a code to your email.';
  const line = await screen.findByText(confirmation);
  expect(line.getAttribute('role')).toBe('status');
  expect(getComputedStyle(line).backgroundColor).toBe('rgb(255, 255, 255)');
  fireEvent.click(screen.getByText('resetPassword.resendCode'));
  expect(screen.queryByText(confirmation)).toBeNull();
  finish(refused);
  await waitFor(() => expect(auth.setErrorToastMessage).toHaveBeenCalledWith('errors.recover'));
  expect(screen.queryByText(confirmation)).toBeNull();
});

test('an older email response cannot confirm a newer failed request', async () => {
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(sent).mockReturnValueOnce(pending).mockResolvedValueOnce(refused));
  requestCode('sms');
  fireEvent.click(await screen.findByText(words.emailCode));
  expect(screen.queryByText('We sent a code to your email.')).toBeNull();
  fireEvent.click(screen.getByText('resetPassword.resendCode'));
  await screen.findByRole('alert');
  finish(sent);
  await pending;
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(screen.queryByText('We sent a code to your email.')).toBeNull();
  expect(screen.getByRole('alert')).toBeTruthy();
});
