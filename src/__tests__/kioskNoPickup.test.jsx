// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ChakraProvider } from '@chakra-ui/react';

// A kiosk page with no pickup spot of its own must not be able to call the shuttle.

vi.mock('../components/VerticalTripPlan/TripPlanMap', () => ({ TripPlanMap: () => null }));
vi.mock('../components/VerticalTripPlan/TripPlanSchedule', () => ({ TripPlanSchedule: () => null }));

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.resetModules();
  window.history.replaceState({}, '', '/');
  localStorage.clear();
});

const NO_PICKUP = [
  '/?mode=kiosk',
  '/?mode=kiosk&kiosk=',
  '/?mode=kiosk&pickup=-78.867576,42.904554',
  '/?mode=kiosk&kiosk=notakiosk',
  '/?mode=kiosk&kiosk=summerbest&pickup=0,0',
  '/?mode=kiosk&kiosk=summerbest&pickup=a,b',
  '/',
];

const mount = async (url) => {
  vi.stubEnv('VITE_KIOSK_WALKUP', 'false');
  window.history.replaceState({}, '', url);
  const { VerticalTripPlan } = await import('../components/VerticalTripPlan/VerticalTripPlan');
  const { default: Ui } = await import('../context/UIStore');
  const { StoreProvider } = await import('../context/RootStore');
  const uiStore = new Ui({});
  uiStore.ux = 'kiosk';
  render(
    <ChakraProvider>
      <StoreProvider store={{ uiStore, trip: { isShuttle: true }, authentication: { loggedIn: false } }}>
        <VerticalTripPlan />
      </StoreProvider>
    </ChakraProvider>
  );
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
};

describe('Summon Shuttle needs a pickup spot', () => {
  test.each(NO_PICKUP)('%s has no Summon Shuttle button', async (url) => {
    await mount(url);
    expect(screen.queryByRole('button', { name: 'Summon Shuttle' })).toBeNull();
  });

  test.each(['bgmclobby', 'summerbest', 'topsjefferson'])('%s keeps the button', async (id) => {
    await mount(`/?mode=kiosk&kiosk=${id}`);
    expect(screen.getByRole('button', { name: 'Summon Shuttle' })).toBeTruthy();
  });

  test.each([
    ['sends the ride while the address names its kiosk', '/?mode=kiosk&kiosk=summerbest', 1],
    ['sends no ride when the address has no kiosk value', '/?mode=kiosk', 0],
    ['sends no ride when the address is not a kiosk page', '/', 0],
    ['sends no ride for a pickup at 0,0', '/?mode=kiosk&kiosk=summerbest&pickup=0,0', 0],
    ['sends no ride when the address changes during the shuttle check', '/?mode=kiosk&kiosk=summerbest', 0, '/map'],
  ])('the PIN form %s', async (_name, url, calls, laterUrl) => {
    const fetchMock = vi.fn(async () => ({ status: 200, json: async () => ({ id: 'r1' }) }));
    vi.stubGlobal('fetch', fetchMock);
    vi.doMock('../hooks/useServiceAvailability', () => ({ checkServiceAvailability: async () => 'available' }));
    window.history.replaceState({}, '', url);
    const { default: ShuttleSummonModal } = await import('../components/VerticalTripPlan/ShuttleSummonModal');
    const { default: Ui } = await import('../context/UIStore');
    const { StoreProvider } = await import('../context/RootStore');
    const uiStore = new Ui({});
    uiStore.ux = 'kiosk';
    const trip = { request: { destination: { title: 'Sample Place', address: '1 Main St', point: { lat: 42.9, lng: -78.8 } } } };
    render(
      <ChakraProvider>
        <StoreProvider store={{ uiStore, trip }}>
          <ShuttleSummonModal
            isOpen onClose={() => {}} onSuccess={() => {}}
            pin="1234" setPin={() => {}} areaCode="716" setAreaCode={() => {}}
            phone1="555" setPhone1={() => {}} phone2="0100" setPhone2={() => {}}
            error="" setError={() => {}}
          />
        </StoreProvider>
      </ChakraProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Summon Shuttle' }));
    if (laterUrl) window.history.replaceState({}, '', laterUrl);
    await act(async () => { await new Promise((r) => setTimeout(r, 200)); });
    expect(fetchMock.mock.calls.filter(([, options]) => String(options?.body || '').includes('"pickup"'))).toHaveLength(calls);
    vi.unstubAllGlobals();
    vi.doUnmock('../hooks/useServiceAvailability');
  });
});
