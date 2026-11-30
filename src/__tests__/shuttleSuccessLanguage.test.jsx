// @vitest-environment jsdom
import { afterEach, describe, expect, test } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { ChakraProvider } from '@chakra-ui/react';

import UIStore from '../context/UIStore';
import { StoreProvider } from '../context/RootStore';
import ShuttleSuccessModal from '../components/VerticalTripPlan/ShuttleSuccessModal';
import kioskDefinitions from '../models/kiosk-definitions';

afterEach(cleanup);

const show = language => {
  const uiStore = new UIStore({});
  uiStore.ux = 'kiosk';
  uiStore.ui = { ...uiStore.ui, language };
  render(
    <ChakraProvider>
      <StoreProvider store={{ uiStore, trip: {} }}>
        <ShuttleSuccessModal
          isOpen onClose={() => {}} successMessage="ok"
          kioskInfo={kioskDefinitions.topsjefferson} timerStarted={false} secondsLeft={0}
        />
      </StoreProvider>
    </ChakraProvider>
  );
};

describe('success screen pickup directions', () => {
  test('are Spanish when the rider chose Spanish', () => {
    show('es');
    expect(screen.getByText(kioskDefinitions.topsjefferson.kioskDirections.es)).toBeTruthy();
    expect(screen.queryByText(kioskDefinitions.topsjefferson.kioskDirections.en)).toBeNull();
  });

  test('are English by default', () => {
    show('en');
    expect(screen.getByText(kioskDefinitions.topsjefferson.kioskDirections.en)).toBeTruthy();
  });
});
