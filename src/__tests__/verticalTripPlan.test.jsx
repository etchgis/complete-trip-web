// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ChakraProvider } from '@chakra-ui/react';
import UIStore from '../context/UIStore';
import { StoreProvider } from '../context/RootStore';

vi.mock('../components/VerticalTripPlan/TripPlanMap', () => ({ TripPlanMap: () => null }));
vi.mock('../components/VerticalTripPlan/TripPlanSchedule', () => ({ TripPlanSchedule: () => null }));

afterEach(() => {
  cleanup();
  delete globalThis.indexedDB;
  vi.unstubAllEnvs();
  vi.resetModules();
  window.history.replaceState({}, '', '/');
  localStorage.clear();
});

test('Tops opens the PIN and phone form directly when both walk-up flags are off', async () => {
  vi.stubEnv('VITE_KIOSK_WALKUP', 'false');
  vi.stubEnv('VITE_KIOSK_WALKUP_DEMO', 'false');
  window.history.replaceState({}, '', '/?mode=kiosk&kiosk=topsjefferson');
  localStorage.setItem('kioskDeviceCredential', 'test-device');
  const { VerticalTripPlan } = await import('../components/VerticalTripPlan/VerticalTripPlan');
  const uiStore = new UIStore({});
  uiStore.ux = 'kiosk';
  const store = { uiStore, trip: { isShuttle: true }, authentication: { loggedIn: false } };

  render(
    <ChakraProvider>
      <StoreProvider store={store}>
        <VerticalTripPlan />
      </StoreProvider>
    </ChakraProvider>
  );

  fireEvent.click(screen.getByRole('button', { name: 'Summon Shuttle' }));

  expect(screen.getByRole('heading', { name: 'Your PIN and phone number' })).toBeTruthy();
  expect(screen.getByLabelText('PIN')).toBeTruthy();
  expect(screen.getByLabelText('Area code')).toBeTruthy();
  expect(screen.getByLabelText('First 3 digits')).toBeTruthy();
  expect(screen.getByLabelText('Last 4 digits')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'I have a PIN' })).toBeNull();
  expect(screen.queryByRole('button', { name: /Use my name and phone number/ })).toBeNull();
  expect(screen.queryByLabelText('First name')).toBeNull();
  expect(screen.queryByLabelText('Last name')).toBeNull();
});

const mountKiosk = async (identity) => {
  vi.stubEnv('VITE_KIOSK_WALKUP', 'true');
  vi.stubEnv('VITE_KIOSK_WALKUP_DEMO', 'false');
  window.history.replaceState({}, '', '/?mode=kiosk&kiosk=topsjefferson');
  vi.doMock('../services/device/kiosk-key-storage', () => ({
    loadKioskRecord: async (id) => (id === 'identity' ? identity : null),
    saveKioskRecord: async () => {},
    deleteKioskRecord: async () => {},
    loadKioskKeyPair: async () => null,
    storeKioskKeyPair: async (p) => p,
  }));
  const { VerticalTripPlan } = await import('../components/VerticalTripPlan/VerticalTripPlan');
  const { StoreProvider: Provider } = await import('../context/RootStore');
  const { default: Ui } = await import('../context/UIStore');
  const uiStore = new Ui({});
  uiStore.ux = 'kiosk';
  const store = { uiStore, trip: { isShuttle: true }, authentication: { loggedIn: false } };
  render(
    <ChakraProvider>
      <Provider store={store}>
        <VerticalTripPlan />
      </Provider>
    </ChakraProvider>
  );
  await act(async () => { await new Promise(r => setTimeout(r, 20)); });
};

test('a kiosk with no identity opens the setup code screen on Summon Shuttle', async () => {
  await mountKiosk(null);
  fireEvent.click(screen.getByRole('button', { name: 'Summon Shuttle' }));
  expect(screen.getByRole('heading', { name: 'Set up this kiosk' })).toBeTruthy();
  expect(screen.getByLabelText('Setup code')).toBeTruthy();
});

test('a kiosk with a stored identity opens the booking choice, loaded at page start', async () => {
  await mountKiosk({ deviceId: 'd1', organizationId: 'o1', locationId: null, label: 'Clinic lobby kiosk', installId: 'i1' });
  fireEvent.click(screen.getByRole('button', { name: 'Summon Shuttle' }));
  expect(screen.getByRole('button', { name: /Use my name and phone number/ })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'Set up this kiosk' })).toBeNull();
});

test('the booking modal stays open when the kiosk is found removed in the background', async () => {
  await mountKiosk({ deviceId: 'd1', organizationId: 'o1', locationId: null, label: 'Clinic lobby kiosk', installId: 'i1' });
  fireEvent.click(screen.getByRole('button', { name: 'Summon Shuttle' }));
  expect(screen.getByRole('button', { name: /Use my name and phone number/ })).toBeTruthy();
  const { markKioskRemoved } = await import('../services/device/kiosk-identity');
  await act(async () => { markKioskRemoved(); });
  expect(screen.getByRole('button', { name: /Use my name and phone number/ })).toBeTruthy();
});

const mountWithIndexedDbSpy = async (url, { ux = 'kiosk', walkup = 'true' } = {}) => {
  vi.doUnmock('../services/device/kiosk-key-storage');
  const open = vi.fn(() => { throw new Error('should not be opened'); });
  globalThis.indexedDB = { open };
  vi.stubEnv('VITE_KIOSK_WALKUP', walkup);
  vi.stubEnv('VITE_KIOSK_WALKUP_DEMO', 'false');
  window.history.replaceState({}, '', url);
  const { VerticalTripPlan } = await import('../components/VerticalTripPlan/VerticalTripPlan');
  const { default: Ui } = await import('../context/UIStore');
  const { StoreProvider: Provider } = await import('../context/RootStore');
  const uiStore = new Ui({});
  uiStore.ux = ux;
  const store = { uiStore, trip: { isShuttle: true }, authentication: { loggedIn: false } };
  render(
    <ChakraProvider>
      <Provider store={store}>
        <VerticalTripPlan />
      </Provider>
    </ChakraProvider>
  );
  await act(async () => { await new Promise(r => setTimeout(r, 20)); });
  return open;
};

test('a PIN kiosk page never opens the kiosk identity database', async () => {
  const open = await mountWithIndexedDbSpy('/?mode=kiosk&kiosk=summerbest');
  expect(open).not.toHaveBeenCalled();
});

test('a kiosk page with no id never opens the kiosk identity database', async () => {
  const open = await mountWithIndexedDbSpy('/?mode=kiosk');
  expect(open).not.toHaveBeenCalled();
});

test('the web app page never opens the kiosk identity database', async () => {
  const open = await mountWithIndexedDbSpy('/', { ux: 'web' });
  expect(open).not.toHaveBeenCalled();
});

test('the call center page never opens the kiosk identity database', async () => {
  const open = await mountWithIndexedDbSpy('/', { ux: 'callcenter' });
  expect(open).not.toHaveBeenCalled();
});

test('Tops with the build switch off never opens the kiosk identity database', async () => {
  const open = await mountWithIndexedDbSpy('/?mode=kiosk&kiosk=topsjefferson', { walkup: 'false' });
  expect(open).not.toHaveBeenCalled();
});

test('Tops with the build switch on does read the identity at page start', async () => {
  const open = await mountWithIndexedDbSpy('/?mode=kiosk&kiosk=topsjefferson');
  expect(open).toHaveBeenCalled();
});

test('tapping Summon Shuttle on a removed kiosk asks the sign-in service again', async () => {
  const recheck = vi.fn().mockResolvedValue(true);
  const actual = await vi.importActual('../services/device/kiosk-token');
  vi.doMock('../services/device/kiosk-token', () => ({
    ...actual,
    recheckRemovedKiosk: recheck,
  }));
  await mountKiosk({ deviceId: 'd1', organizationId: 'o1', locationId: null, label: 'Clinic lobby kiosk', installId: 'i1' });
  const { markKioskRemoved } = await import('../services/device/kiosk-identity');
  await act(async () => { markKioskRemoved(); });
  fireEvent.click(screen.getByRole('button', { name: 'Summon Shuttle' }));
  expect(recheck).toHaveBeenCalledTimes(1);
  vi.doUnmock('../services/device/kiosk-token');
});
