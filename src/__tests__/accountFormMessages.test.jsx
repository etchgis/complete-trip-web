// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { ChakraProvider } from '@chakra-ui/react';
import { StoreProvider } from '../context/RootStore';
import { EditPassword } from '../components/Settings/EditPassword';
import authentication from '../services/transport/authentication';

vi.mock('../models/useTranslation', () => ({ default: () => ({ t: key => key }) }));

const password = 'ExamplePass42!';
const phone = '+12025550142';
const code = '735821';
let spies;

beforeEach(() => {
  spies = ['log', 'info', 'debug', 'warn', 'error'].map(method =>
    vi.spyOn(console, method).mockImplementation(() => {})
  );
  vi.stubGlobal('fetch', vi.fn(async () => ({ status: 200, json: async () => ({}) })));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function checkMessages(...values) {
  const messages = JSON.stringify(spies.map(spy => spy.mock.calls));
  for (const value of values) expect(messages).not.toContain(value);
}

test('account requests keep passwords, codes, and phone numbers out of console messages', async () => {
  const email = 'rider@example.com';
  await authentication.register(email, phone, 'example', password, {});
  await authentication.confirm('example-sid', phone, code);
  await authentication.reset(email, code, password);
  checkMessages(password, code, phone);
});

test('server answers to sign-up and login requests stay out of console messages', async () => {
  const accessToken = 'example-access-token';
  const answer = { accessToken, refreshToken: 'example-refresh-token' };
  for (const status of [200, 400]) {
    fetch.mockResolvedValue({ status, json: async () => ({ ...answer, error: 'example' }) });
    await authentication.register('rider@example.com', phone, 'example', password, {}).catch(() => {});
    await authentication.login('rider@example.com', password).catch(() => {});
  }
  checkMessages(accessToken, answer.refreshToken, password);
});

test('password settings keep entered values out of console messages', () => {
  const { container } = render(
    <ChakraProvider>
      <StoreProvider store={{ authentication: {}, uiStore: {} }}>
        <EditPassword />
      </StoreProvider>
    </ChakraProvider>
  );
  const current = 'CurrentPass53!';
  const confirmation = 'ConfirmPass64!';
  const change = (name, value) =>
    fireEvent.change(container.querySelector('input[name="' + name + '"]'), { target: { value } });
  change('password', current);
  change('new_password_test', confirmation);
  change('new_password', password);
  const pin = '8462';
  const fields = container.querySelectorAll('input[autocomplete="one-time-code"]');
  expect(fields).toHaveLength(pin.length);
  fields.forEach((field, i) => fireEvent.change(field, { target: { value: pin[i] } }));
  checkMessages(current, confirmation, password, pin, code, phone);
});
