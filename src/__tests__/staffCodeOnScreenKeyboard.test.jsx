// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { ChakraProvider } from '@chakra-ui/react';

// A large kiosk has no keyboard of its own, so the staff code box has to take
// what the on-screen keyboard types.

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.resetModules();
  window.history.replaceState({}, '', '/');
  localStorage.clear();
});

const mountBox = async (kioskId) => {
  vi.stubEnv('VITE_KIOSK_WALKUP', 'true');
  window.history.replaceState({}, '', `/?mode=kiosk&kiosk=${kioskId}`);
  vi.doMock('../services/device/kiosk-key-storage', () => ({
    loadKioskRecord: async () => null,
    saveKioskRecord: async () => {},
    deleteKioskRecord: async () => {},
    loadKioskKeyPair: async () => null,
    storeKioskKeyPair: async (p) => p,
  }));
  const { default: KioskSetupScreen } = await import('../components/VerticalTripPlan/KioskSetupScreen');
  const { StoreProvider } = await import('../context/RootStore');
  const { default: UIStore } = await import('../context/UIStore');
  const uiStore = new UIStore({});
  uiStore.ux = 'kiosk';
  render(
    <ChakraProvider>
      <StoreProvider store={{ uiStore }}>
        <KioskSetupScreen isOpen onClose={() => {}} />
      </StoreProvider>
    </ChakraProvider>
  );
  return uiStore;
};

test('on a large kiosk the on-screen keyboard types into the code box', async () => {
  const uiStore = await mountBox('summerbest');
  expect(uiStore.activeInput).toBe('kioskSetupCode');
  await act(async () => { uiStore.setKeyboardInputValue('ab2c'); });
  expect(screen.getByRole('textbox', { name: 'Code' }).value).toBe('AB2C');
});

test('characters a code never has are dropped from the keyboard value too', async () => {
  const uiStore = await mountBox('bgmclobby');
  await act(async () => { uiStore.setKeyboardInputValue('a0o1b'); });
  expect(screen.getByRole('textbox', { name: 'Code' }).value).toBe('AB');
  expect(uiStore.getKeyboardInputValue('kioskSetupCode')).toBe('AB');
});

test('a tablet with its own keyboard leaves the on-screen keyboard alone', async () => {
  const uiStore = await mountBox('topsjefferson');
  expect(uiStore.activeInput).not.toBe('kioskSetupCode');
});
