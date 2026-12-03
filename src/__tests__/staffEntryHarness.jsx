import { vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { ChakraProvider } from '@chakra-ui/react';
import { MemoryRouter } from 'react-router-dom';
import kioskDefinitions from '../models/kiosk-definitions';

// Shared setup for the staff entry tests. Each call loads the kiosk page fresh
// for an address, with the browser storage, the sign-in service and the code
// redeem call replaced by fakes. Nothing reaches a real service.

// Neutral walk-up kiosk definition added for tests so they do not depend on one
// organization's kiosk.
const addClinicKiosk = (defs) => {
  defs.clinicwalkup = {
    ...defs.topsjefferson,
    displayName: 'Clinic lobby kiosk',
    description: 'Test kiosk',
    pickupDescription: 'Front door',
    pickupAddress: '1 Test Way',
    kioskDirections: {
      en: 'Wait at the front door.',
      es: 'Espere en la puerta principal.',
    },
    walkUpBooking: true,
  };
};
addClinicKiosk(kioskDefinitions);

export const TOPS = '/?mode=kiosk&kiosk=topsjefferson';
export const CLINIC = '/?mode=kiosk&kiosk=clinicwalkup';
export const IDENTITY = { deviceId: 'd1', organizationId: 'o1', locationId: 's1', label: 'Clinic lobby kiosk', installId: 'i1' };

export const BANNED = [/trusted/i, /security code/i, /set up/i, /setup/i, /set-up/i];

export const sameId = (html) =>
  html.replace(/id="[^"]*"/g, 'id=""').replace(/for="[^"]*"/g, 'for=""').replace(/aria-[a-z]+="[^"]*:r[^"]*"/g, '');

const nothing = () => ({ default: () => null });

export const mountPage = async ({
  url,
  walkup = 'true',
  stored = null,
  tokenAnswer = 'ok', // 'ok' | 'removed' | 'network'
  redeem = null,
  largeScreen = false,
}) => {
  const calls = [];
  const records = new Map(stored ? [['identity', stored]] : []);
  const open = vi.fn(() => { throw new Error('should not be opened'); });
  globalThis.indexedDB = { open };
  vi.stubEnv('VITE_KIOSK_WALKUP', walkup);
  vi.stubEnv('VITE_KIOSK_WALKUP_DEMO', 'false');
  window.history.replaceState({}, '', url);
  vi.doMock('../services/device/kiosk-key-storage', () => ({
    loadKioskRecord: async (id) => { calls.push('load'); return records.has(id) ? records.get(id) : null; },
    saveKioskRecord: async (id, value) => { calls.push('save'); records.set(id, value); },
    deleteKioskRecord: async (id) => { calls.push('delete'); records.delete(id); },
    loadKioskKeyPair: async () => { calls.push('keys'); return { publicKey: {}, privateKey: {} }; },
    storeKioskKeyPair: async (p) => p,
  }));
  vi.doMock('../services/device/kiosk-key-load-or-create', () => ({
    loadOrCreateKioskKeyPair: async () => ({ publicKey: {}, privateKey: {} }),
  }));
  vi.doMock('../services/device/kiosk-crypto', () => ({
    exportKioskPublicKey: async () => ({ kty: 'EC', crv: 'P-256', x: 'x', y: 'y' }),
    generateKioskKeyPair: async () => ({}),
    signKioskNonce: async () => new Uint8Array(64),
  }));
  if (largeScreen) {
    vi.doMock('../models/kiosk-definitions', async () => {
      const actual = await vi.importActual('../models/kiosk-definitions');
      addClinicKiosk(actual.default);
      return {
        ...actual,
        getCurrentKioskConfig: () => {
          const config = actual.getCurrentKioskConfig();
          return config ? { ...config, device: { ...config.device, screen: 'large' } } : config;
        },
      };
    });
  } else {
    // Re-register after resetModules reloads kiosk-definitions cleanly.
    const { default: defs } = await import('../models/kiosk-definitions');
    addClinicKiosk(defs);
  }
  if (redeem) {
    vi.doMock('../services/device/kiosk-setup', async () => ({
      ...(await vi.importActual('../services/device/kiosk-setup')),
      redeemKioskCode: (...a) => redeem(...a),
    }));
  }
  vi.stubGlobal('fetch', vi.fn(async (u) => {
    if (tokenAnswer === 'network') throw new TypeError('network');
    if (tokenAnswer === 'removed') {
      return { status: 403, json: async () => ({ code: 'DEVICE_REVOKED' }) };
    }
    if (String(u).endsWith('/challenge')) return { status: 200, json: async () => ({ nonce: 'abcd' }) };
    return { status: 200, json: async () => ({ token: 't', expiresAt: new Date(Date.now() + 600000).toISOString() }) };
  }));
  vi.doMock('../components/VerticalTripPlan/TripPlanMap', () => ({ TripPlanMap: () => null }));
  vi.doMock('../components/VerticalTripPlan/TripPlanSchedule', () => ({ TripPlanSchedule: () => null }));
  vi.doMock('../Pages/Map', nothing);
  vi.doMock('../Pages/Home', nothing);
  vi.doMock('../components/Sidebar', nothing);
  vi.doMock('../components/OnScreenKeyboard', nothing);
  vi.doMock('../components/Loader', nothing);
  vi.doMock('../components/Wizard', nothing);
  vi.doMock('../components/LoginRegister', nothing);
  vi.doMock('../components/MFA/MFAVerify', () => ({ MFAVerify: () => null }));
  vi.doMock('../components/ErrorToastMessage', nothing);

  const { default: Layout } = await import('../Pages/Layout');
  const { VerticalTripPlan } = await import('../components/VerticalTripPlan/VerticalTripPlan');
  const { default: Ui } = await import('../context/UIStore');
  const { StoreProvider } = await import('../context/RootStore');
  const uiStore = new Ui({});
  uiStore.ux = 'kiosk';
  const store = {
    uiStore,
    trip: { isShuttle: true },
    mapStore: { setMapStyle: () => {} },
    caregivers: { inviteCode: null },
    authentication: { loggedIn: false, user: null, requireMFA: false, inTransaction: false },
  };
  const view = render(
    <ChakraProvider>
      <StoreProvider store={store}>
        <MemoryRouter>
          <Layout>
            <VerticalTripPlan />
          </Layout>
        </MemoryRouter>
      </StoreProvider>
    </ChakraProvider>
  );
  await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
  return { view, open, calls, records, body: () => view.container.ownerDocument.body };
};

export const settle = (ms = 30) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

export const resetPage = async (cleanup) => {
  cleanup();
  vi.doUnmock('../services/device/kiosk-setup');
  vi.doUnmock('../models/kiosk-definitions');
  vi.doUnmock('../services/device/kiosk-token');
  delete globalThis.indexedDB;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
  window.history.replaceState({}, '', '/');
  localStorage.clear();
};
