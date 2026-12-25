// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { ChakraProvider } from '@chakra-ui/react';
import { MemoryRouter } from 'react-router-dom';
import { StoreProvider } from '../context/RootStore';
import Layout from '../Pages/Layout';

// The parts around the sign-in window have their own needs (map, live services),
// so they are left out here.
vi.mock('../Pages/Map', () => ({ default: () => null }));
vi.mock('../Pages/Home', () => ({ default: () => null }));
vi.mock('../components/ErrorToastMessage', () => ({ default: () => null }));
vi.mock('../components/OnScreenKeyboard', () => ({ default: () => null }));
vi.mock('../components/Loader', () => ({ default: () => null }));
vi.mock('../components/Navbar', () => ({ default: () => null }));
vi.mock('../components/Sidebar', () => ({ default: () => null }));
vi.mock('../components/Wizard', () => ({ default: () => null }));
vi.mock('../components/MFA/MFAVerify', () => ({ MFAVerify: () => null }));
vi.mock('../components/VerticalTripPlan/KioskSetupScreen', () => ({ default: () => null }));
vi.mock('../components/LoginRegister', () => ({ default: () => <p>sign-in form</p> }));
vi.mock('../components/Modal', () => ({
  default: ({ isOpen, children }) => (isOpen ? <div>{children}</div> : null),
}));
vi.mock('../models/useTranslation', () => ({ default: () => ({ t: (key) => key }) }));

const store = {
  caregivers: {},
  uiStore: { ux: 'webapp' },
  authentication: { user: {}, loggedIn: false, initialAuthComplete: true, auth: () => {}, reset: () => {} },
};

const open = (address) =>
  render(
    <ChakraProvider>
      <StoreProvider store={store}>
        <MemoryRouter initialEntries={[address]}>
          <Layout showMap={false}>
            <p>page content</p>
          </Layout>
        </MemoryRouter>
      </StoreProvider>
    </ChakraProvider>
  );

afterEach(cleanup);

describe('page layout', () => {
  test('shows the page with the sign-in window closed', () => {
    open('/map');
    expect(screen.queryByText('page content')).not.toBeNull();
    expect(screen.queryByText('sign-in form')).toBeNull();
  });

  test('opens the sign-in window from the address', () => {
    open('/map?login=true');
    expect(screen.queryByText('sign-in form')).not.toBeNull();
  });
});
