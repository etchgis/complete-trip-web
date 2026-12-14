// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ChakraProvider } from '@chakra-ui/react';

// The staff code box on a large kiosk: Spanish pickup line on the Ready screen,
// and a refused code typed on the on-screen keyboard that can be typed again.

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.doUnmock('../services/device/kiosk-setup');
  vi.resetModules();
  window.history.replaceState({}, '', '/');
  localStorage.clear();
});

const IDENTITY = { deviceId: 'd1', organizationId: 'o1', locationId: 's1', label: 'Lobby kiosk' };

const mountBox = async (kioskId, { language = 'en', redeem } = {}) => {
  vi.stubEnv('VITE_KIOSK_WALKUP', 'true');
  window.history.replaceState({}, '', `/?mode=kiosk&kiosk=${kioskId}`);
  const records = new Map();
  vi.doMock('../services/device/kiosk-key-storage', () => ({
    loadKioskRecord: async (id) => records.get(id) ?? null,
    saveKioskRecord: async (id, value) => { records.set(id, value); },
    deleteKioskRecord: async () => {},
    loadKioskKeyPair: async () => ({ publicKey: {}, privateKey: {} }),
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
  vi.doMock('../services/device/kiosk-setup', async () => ({
    ...(await vi.importActual('../services/device/kiosk-setup')),
    redeemKioskCode: (...a) => redeem(...a),
  }));
  const { default: KioskSetupScreen } = await import('../components/VerticalTripPlan/KioskSetupScreen');
  const { StoreProvider } = await import('../context/RootStore');
  const { default: UIStore } = await import('../context/UIStore');
  const uiStore = new UIStore({});
  uiStore.ux = 'kiosk';
  uiStore.ui = { ...uiStore.ui, language };
  render(
    <ChakraProvider>
      <StoreProvider store={{ uiStore }}>
        <KioskSetupScreen isOpen onClose={() => {}} />
      </StoreProvider>
    </ChakraProvider>
  );
  return uiStore;
};

const settle = (ms = 30) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

test.each([
  ['bgmclobby', 'en', 'Pickup: NFTA paratransit stop at the High Street entrance'],
  ['bgmclobby', 'es', 'Recogida: Parada de paratránsito de NFTA en la entrada de High Street'],
  ['summerbest', 'es', 'Recogida: Entrada principal de la estación Summer-Best'],
])('the Ready screen on %s in %s shows the pickup line for that language', async (kiosk, language, expected) => {
  const uiStore = await mountBox(kiosk, { language, redeem: async () => ({ ok: true, ...IDENTITY }) });
  await act(async () => { uiStore.setKeyboardInputValue('ABCD2345'); });
  fireEvent.click(screen.getByRole('button', { name: language === 'es' ? /Aceptar|OK/ : 'OK' }));
  await settle(80);
  expect(screen.getByText(expected)).toBeTruthy();
});

test('a refused code typed on the on-screen keyboard empties the field and the next typing works', async () => {
  const redeem = vi.fn()
    .mockResolvedValueOnce({ ok: false, kind: 'invalid' })
    .mockResolvedValueOnce({ ok: true, ...IDENTITY });
  const uiStore = await mountBox('summerbest', { redeem });
  await act(async () => { uiStore.setKeyboardInputValue('ABCD2345'); });
  fireEvent.click(screen.getByRole('button', { name: 'OK' }));
  await settle();
  expect(screen.getByText('That code did not work.')).toBeTruthy();
  expect(screen.getByRole('textbox', { name: 'Code' }).value).toBe('');
  expect(uiStore.getKeyboardInputValue('kioskSetupCode')).toBe('');

  await act(async () => { uiStore.setKeyboardInputValue('WXYZ6789'); });
  expect(screen.queryByText('That code did not work.')).toBeNull();
  expect(screen.getByRole('textbox', { name: 'Code' }).value).toBe('WXYZ-6789');
  fireEvent.click(screen.getByRole('button', { name: 'OK' }));
  await settle(80);
  expect(redeem).toHaveBeenCalledTimes(2);
  expect(screen.getByRole('heading', { name: 'Ready' })).toBeTruthy();
});
