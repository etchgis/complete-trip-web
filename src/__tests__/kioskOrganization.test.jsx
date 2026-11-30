// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ChakraProvider } from '@chakra-ui/react';

import UIStore from '../context/UIStore';
import { StoreProvider } from '../context/RootStore';
import ShuttleSummonModal from '../components/VerticalTripPlan/ShuttleSummonModal';
import kioskDefinitions, { getKioskOrganizationId } from '../models/kiosk-definitions';

const NFTA = '3738f2ea-ddc0-4d86-9a8a-4f2ed531a486';
const OTHER = 'e8065a93-f0c4-468b-a47b-d9574eecb179';

vi.mock('../hooks/useServiceAvailability', () => ({
  checkServiceAvailability: () => Promise.resolve('available'),
}));

const setUrl = query => window.history.replaceState({}, '', `/?mode=kiosk&kiosk=topsjefferson${query}`);

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  cleanup();
  window.history.replaceState({}, '', '/');
});

describe('kiosk organization', () => {
  test('every definition names the NFTA organization', () => {
    for (const def of Object.values(kioskDefinitions)) expect(def.organizationId).toBe(NFTA);
  });

  test('default is the NFTA organization', () => {
    setUrl('');
    expect(getKioskOrganizationId()).toBe(NFTA);
  });

  test('org in the URL is ignored without the build flag', () => {
    setUrl(`&org=${OTHER}`);
    expect(getKioskOrganizationId()).toBe(NFTA);
  });

  test('org in the URL is used with the build flag', () => {
    vi.stubEnv('VITE_KIOSK_ALLOW_ORG_OVERRIDE', 'true');
    setUrl(`&org=${OTHER}`);
    expect(getKioskOrganizationId()).toBe(OTHER);
  });

  test('a value that is not a uuid is ignored even with the flag', () => {
    vi.stubEnv('VITE_KIOSK_ALLOW_ORG_OVERRIDE', 'true');
    setUrl('&org=nope');
    expect(getKioskOrganizationId()).toBe(NFTA);
  });
});

describe('PIN request body', () => {
  const bookWith = async () => {
    const fetchMock = vi.fn().mockResolvedValue({ status: 200, json: async () => ({ id: 'r1' }) });
    vi.stubGlobal('fetch', fetchMock);
    const uiStore = new UIStore({});
    uiStore.ux = 'kiosk';
    const store = {
      uiStore,
      trip: { request: { destination: { title: 'Tops', address: '1 Main St', point: { lat: 42.9, lng: -78.8 } } } },
    };
    render(
      <ChakraProvider>
        <StoreProvider store={store}>
          <ShuttleSummonModal
            isOpen onClose={() => {}} onSuccess={() => {}}
            pin="1234" setPin={() => {}} areaCode="716" setAreaCode={() => {}}
            phone1="555" setPhone1={() => {}} phone2="0123" setPhone2={() => {}}
            error="" setError={() => {}}
          />
        </StoreProvider>
      </ChakraProvider>
    );
    const buttons = screen.getAllByRole('button').filter(b => /shuttle|pedir|solicit/i.test(b.textContent));
    fireEvent.click(buttons[buttons.length - 1]);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    return JSON.parse(fetchMock.mock.calls[0][1].body);
  };

  test('carries the NFTA organization by default', async () => {
    setUrl('');
    expect((await bookWith()).organization).toBe(NFTA);
  });

  test('carries the chosen organization when the override is allowed', async () => {
    vi.stubEnv('VITE_KIOSK_ALLOW_ORG_OVERRIDE', 'true');
    setUrl(`&org=${OTHER}`);
    expect((await bookWith()).organization).toBe(OTHER);
  });
});
