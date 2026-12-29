// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ChakraProvider } from '@chakra-ui/react';
import { LoginRegister } from '../components/LoginRegister/LoginRegister';

vi.mock('../config', () => ({ default: {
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
vi.mock('../models/useTranslation', () => ({ default: () => ({ t: key => key }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const reply = (status, body) => ({ status, json: async () => body });
const sent = reply(200, { concealed: '***' });
const bodyAt = index => JSON.parse(fetch.mock.calls.at(index)[1].body);

function requestCode(method) {
  render(<ChakraProvider><LoginRegister /></ChakraProvider>);
  fireEvent.click(screen.getByText('loginWizard.login'));
  fireEvent.click(screen.getByTestId('forgot-password-link'));
  fireEvent.change(document.querySelector('input[type=email]'), { target: { value: 'rider@example.com' } });
  fireEvent.click(screen.getByText('forgotPassword.' + method));
  fireEvent.click(screen.getByText('forgotPassword.sendCode'));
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
