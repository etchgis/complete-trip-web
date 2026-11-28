// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ChakraProvider } from '@chakra-ui/react';
import UIStore from '../context/UIStore';
import { StoreProvider } from '../context/RootStore';

vi.mock('../components/VerticalTripPlan/TripPlanMap', () => ({ TripPlanMap: () => null }));
vi.mock('../components/VerticalTripPlan/TripPlanSchedule', () => ({ TripPlanSchedule: () => null }));

afterEach(() => {
  cleanup();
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
