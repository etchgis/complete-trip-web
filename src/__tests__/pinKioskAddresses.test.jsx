// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ChakraProvider } from '@chakra-ui/react';

// The two PIN kiosk addresses, an address with no kiosk id and an unknown id are
// not walk-up kiosks. With the walk-up build switch on they must never show the
// setup screen or the name and phone choice, never read the browser database,
// and show the same PIN page as a build with the switch off.

vi.mock('../components/VerticalTripPlan/TripPlanMap', () => ({ TripPlanMap: () => null }));
vi.mock('../components/VerticalTripPlan/TripPlanSchedule', () => ({ TripPlanSchedule: () => null }));

const ADDRESSES = [
  '/?mode=kiosk&kiosk=bgmclobby',
  '/?mode=kiosk&kiosk=summerbest',
  '/?mode=kiosk',
  '/?mode=kiosk&kiosk=notakiosk',
];

afterEach(() => {
  cleanup();
  delete globalThis.indexedDB;
  vi.unstubAllEnvs();
  vi.resetModules();
  vi.doUnmock('../services/device/kiosk-key-storage');
  window.history.replaceState({}, '', '/');
  localStorage.clear();
});

const sameId = (html) => html.replace(/id="[^"]*"/g, 'id=""').replace(/for="[^"]*"/g, 'for=""').replace(/aria-[a-z]+="[^"]*:r[^"]*"/g, '');

// Opens the kiosk page for an address, taps Summon Shuttle and returns the page
// markup. The identity database is a spy that fails if it is opened.
const tapSummon = async (url, { walkup, storedIdentity }) => {
  const open = vi.fn(() => { throw new Error('should not be opened'); });
  globalThis.indexedDB = { open };
  vi.stubEnv('VITE_KIOSK_WALKUP', walkup);
  vi.stubEnv('VITE_KIOSK_WALKUP_DEMO', 'false');
  window.history.replaceState({}, '', url);
  if (storedIdentity) {
    vi.doMock('../services/device/kiosk-key-storage', () => ({
      loadKioskRecord: async (id) => (id === 'identity' ? storedIdentity : null),
      saveKioskRecord: async () => {},
      deleteKioskRecord: async () => {},
      loadKioskKeyPair: async () => null,
      storeKioskKeyPair: async (p) => p,
    }));
  }
  const { VerticalTripPlan } = await import('../components/VerticalTripPlan/VerticalTripPlan');
  const { default: Ui } = await import('../context/UIStore');
  const { StoreProvider } = await import('../context/RootStore');
  const uiStore = new Ui({});
  uiStore.ux = 'kiosk';
  const store = { uiStore, trip: { isShuttle: true }, authentication: { loggedIn: false } };
  const view = render(
    <ChakraProvider>
      <StoreProvider store={store}>
        <VerticalTripPlan />
      </StoreProvider>
    </ChakraProvider>
  );
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  fireEvent.click(screen.getByRole('button', { name: 'Summon Shuttle' }));
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  const html = view.container.ownerDocument.body.innerHTML;
  const seen = {
    setupHeading: screen.queryByRole('heading', { name: 'Set up this kiosk' }) !== null,
    setupCode: screen.queryByLabelText('Setup code') !== null,
    nameAndPhone: screen.queryByRole('button', { name: /Use my name and phone number/ }) !== null,
    havePin: screen.queryByRole('button', { name: 'I have a PIN' }) !== null,
  };
  cleanup();
  vi.resetModules();
  return { html, open, seen };
};

describe.each(ADDRESSES)('PIN kiosk address %s with the walk-up build switch on', (url) => {
  test('opens the PIN form, never the setup screen or the name and phone choice', async () => {
    const { html, open, seen } = await tapSummon(url, { walkup: 'true' });
    expect(seen).toEqual({ setupHeading: false, setupCode: false, nameAndPhone: false, havePin: false });
    expect(html).toContain('Your PIN and phone number');
    expect(open).not.toHaveBeenCalled();
  });

  test('a stored identity on the tablet changes nothing', async () => {
    const identity = { deviceId: 'd1', organizationId: 'o1', locationId: null, label: 'x', installId: 'i1' };
    const { html, open, seen } = await tapSummon(url, { walkup: 'true', storedIdentity: identity });
    expect(seen).toEqual({ setupHeading: false, setupCode: false, nameAndPhone: false, havePin: false });
    expect(html).toContain('Your PIN and phone number');
    expect(html).not.toContain('Set up this kiosk');
    expect(open).not.toHaveBeenCalled();
  });

  test('the page after tapping Summon is the same as with the build switch off', async () => {
    const on = await tapSummon(url, { walkup: 'true' });
    const off = await tapSummon(url, { walkup: 'false' });
    expect(sameId(on.html)).toBe(sameId(off.html));
  });
});

describe('where Summon Shuttle goes', () => {
  test('is always the PIN form for a kiosk that does not offer walk-up booking', async () => {
    const { default: definitions } = await import('../models/kiosk-definitions');
    const { summonDestination, isWalkUpAvailable } = await import('../models/kiosk-walkup');
    const configs = [definitions.bgmclobby, definitions.summerbest, null, undefined, {}, { walkUpBooking: false }];
    for (const config of configs) {
      for (const identity of [true, false]) {
        const flags = { enabledInBuild: true, demo: false, identity };
        expect(summonDestination(config, flags)).toBe('pin');
        expect(isWalkUpAvailable(config, flags)).toBe(false);
      }
    }
    expect(definitions.bgmclobby.walkUpBooking).toBeUndefined();
    expect(definitions.summerbest.walkUpBooking).toBeUndefined();
    expect(summonDestination(definitions.topsjefferson, { enabledInBuild: true, demo: false, identity: false })).toBe('setup');
  });
});
