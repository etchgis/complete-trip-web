// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ChakraProvider } from '@chakra-ui/react';

import UIStore from '../context/UIStore';
import { StoreProvider } from '../context/RootStore';
import config from '../config';
import WalkUpBookingModal, { BOOKING_KEY_MAX_AGE_MS, WALKUP_IDLE_MS, clearPendingBooking } from '../components/VerticalTripPlan/WalkUpBookingModal';
import { RideRequestError } from '../services/transport/rideRequestError';

const requestWalkUp = vi.fn();
const lookupWalkUp = vi.fn();
const verdict = vi.fn();

vi.mock('../services/transport/rides', async () => {
  const errors = await import('../services/transport/rideRequestError');
  return {
    default: { requestWalkUp: (...args) => requestWalkUp(...args), lookupWalkUp: (...args) => lookupWalkUp(...args) },
    ...errors,
  };
});

const pickupSwap = vi.fn();
vi.mock('../services/device/kiosk-setup', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, getKioskPickupLine: (...args) => pickupSwap(...args) ?? actual.getKioskPickupLine(...args) };
});

vi.mock('../hooks/useServiceAvailability', () => ({
  checkServiceAvailability: (...args) => verdict(...args),
}));

const makeStore = () => {
  const uiStore = new UIStore({});
  uiStore.ux = 'kiosk';
  return {
    uiStore,
    trip: { request: { destination: { title: 'Tops', address: '1 Main St', point: { lat: 42.9, lng: -78.8 } } } },
  };
};

let store;
let onClose;
let onSuccess;
let onChoosePin;

const renderModal = (props = {}) =>
  render(
    <ChakraProvider>
      <StoreProvider store={store}>
        <WalkUpBookingModal
          isOpen
          onClose={onClose}
          onSuccess={onSuccess}
          onChoosePin={onChoosePin}
          {...props}
        />
      </StoreProvider>
    </ChakraProvider>
  );

const type = (label, value) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
// A check-screen row has a bold label and the value in separate elements.
const rowText = text => screen.getByText((_, el) => el.tagName === 'P' && el.textContent === text);
const click = name => fireEvent.click(screen.getByRole('button', { name }));

const goToNameScreen = () => click(/Use my name and phone number/);

const fillName = () => {
  type('First name', 'Ana');
  type('Last name', 'Diaz');
  type('Phone number', '7165550123');
};

const goToCheck = () => {
  goToNameScreen();
  fillName();
  click('Next');
  click('No thanks');
};

beforeEach(() => {
  store = makeStore();
  onClose = vi.fn();
  onSuccess = vi.fn();
  onChoosePin = vi.fn();
  clearPendingBooking();
  requestWalkUp.mockReset();
  pickupSwap.mockReset();
  lookupWalkUp.mockReset();
  lookupWalkUp.mockResolvedValue({ state: 'in_progress' });
  verdict.mockReset();
  verdict.mockResolvedValue('available');
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
});

test('keeps actions outside the scroll area and tracks the visual viewport', () => {
  const viewport = new EventTarget();
  viewport.height = 704;
  viewport.offsetTop = 0;
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
  const { unmount } = renderModal();
  const dialog = screen.getByRole('dialog');
  expect(dialog.querySelector('.walkup-scroll').contains(dialog.querySelector('[data-test-id=walkup-use-name]'))).toBe(false);
  expect(dialog.querySelector('.walkup-footer').contains(dialog.querySelector('[data-test-id=walkup-use-name]'))).toBe(true);
  expect(document.documentElement.style.getPropertyValue('--walkup-viewport-height')).toBe('704px');
  viewport.height = 400;
  viewport.offsetTop = 12;
  act(() => viewport.dispatchEvent(new Event('scroll')));
  expect(document.documentElement.style.getPropertyValue('--walkup-viewport-height')).toBe('400px');
  expect(document.documentElement.style.getPropertyValue('--walkup-viewport-top')).toBe('12px');
  unmount();
  expect(document.documentElement.style.getPropertyValue('--walkup-viewport-height')).toBe('');
  delete window.visualViewport;
});

describe('screen A', () => {
  test('shows both ways to book and a Back button', () => {
    renderModal();
    expect(screen.getByRole('heading', { name: 'Summon the shuttle' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Use my name and phone number/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'I have a PIN' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Back' })).toBeTruthy();
  });

  test('the PIN button is first, then name and phone, then Back', () => {
    renderModal();
    const names = screen.getAllByRole('button').map(b => b.textContent);
    const pin = names.findIndex(n => n === 'I have a PIN');
    const namePhone = names.findIndex(n => n.startsWith('Use my name and phone number'));
    const back = names.findIndex(n => n === 'Back');
    expect(pin).toBeGreaterThanOrEqual(0);
    expect(pin).toBeLessThan(namePhone);
    expect(namePhone).toBeLessThan(back);
  });

  test('the choices are in the same order in Spanish', () => {
    store.uiStore.ui = { ...store.uiStore.ui, language: 'es' };
    renderModal();
    const names = screen.getAllByRole('button').map(b => b.textContent);
    expect(names.findIndex(n => n === 'Tengo un PIN')).toBeLessThan(
      names.findIndex(n => n.startsWith('Usar mi nombre y teléfono'))
    );
  });

  test('I have a PIN hands over to the PIN form', () => {
    renderModal();
    click('I have a PIN');
    expect(onChoosePin).toHaveBeenCalled();
  });
});

describe('name and phone', () => {
  test('empty fields show an error each and mark the fields invalid', () => {
    renderModal();
    goToNameScreen();
    click('Next');
    expect(screen.getByText('Type your first name.')).toBeTruthy();
    expect(screen.getByText('Type your last name.')).toBeTruthy();
    expect(screen.getByText('Type all 10 digits of your phone number.')).toBeTruthy();
    expect(screen.getByLabelText('First name').getAttribute('aria-invalid')).toBe('true');
  });

  test('the steps use no form, so Next cannot submit a form around the modal', () => {
    const { container } = renderModal();
    goToNameScreen();
    expect(container.querySelector('form')).toBeNull();
    type('First name', 'Maria');
    type('Last name', 'Lopez');
    type('Phone number', '7165550123');
    fireEvent.keyDown(screen.getByLabelText('Phone number'), { key: 'Enter' });
    expect(screen.getByText('Do you want the app?')).toBeTruthy();
    expect(container.querySelector('form')).toBeNull();
  });

  test('phone is digits only, at most 10, shown formatted', () => {
    renderModal();
    goToNameScreen();
    type('Phone number', '(716) 555-0123 99');
    expect(screen.getByLabelText('Phone number').value).toBe('(716) 555-0123');
  });

  test('a short phone is refused', () => {
    renderModal();
    goToNameScreen();
    fillName();
    type('Phone number', '71655');
    click('Next');
    expect(screen.getByText('Type all 10 digits of your phone number.')).toBeTruthy();
  });
});

describe('email', () => {
  test('is optional: No thanks goes to the check screen with no app link', () => {
    renderModal();
    goToNameScreen();
    fillName();
    click('Next');
    expect(screen.getByRole('heading', { name: 'Do you want the app?' })).toBeTruthy();
    click('No thanks');
    expect(screen.getByRole('heading', { name: 'Confirm your ride' })).toBeTruthy();
    expect(screen.queryByText(/App link/)).toBeNull();
  });

  const goToEmailScreen = () => {
    renderModal();
    goToNameScreen();
    fillName();
    click('Next');
  };
  const nextButton = () => screen.queryByRole('button', { name: 'Next' });

  test('Next is hidden and No thanks shows while the email is empty', () => {
    goToEmailScreen();
    expect(nextButton()).toBeNull();
    expect(screen.getByRole('button', { name: 'No thanks' })).toBeTruthy();
  });

  test('Next stays hidden while the email is not valid', () => {
    goToEmailScreen();
    type(/Email/, 'nope');
    expect(nextButton()).toBeNull();
    type(/Email/, 'ana@example');
    expect(nextButton()).toBeNull();
  });

  test('Next shows with a valid email and is announced politely once', () => {
    goToEmailScreen();
    type(/Email/, 'ana@example.com');
    expect(nextButton()).toBeTruthy();
    const note = screen.getByText('The Next button is ready.');
    expect(note.getAttribute('aria-live')).toBe('polite');
    expect(document.activeElement).not.toBe(nextButton());
  });

  test('Next goes away again when the email is cleared or made invalid', () => {
    goToEmailScreen();
    type(/Email/, 'ana@example.com');
    expect(nextButton()).toBeTruthy();
    type(/Email/, '');
    expect(nextButton()).toBeNull();
    expect(screen.queryByText('The Next button is ready.')).toBeNull();
    type(/Email/, 'ana@example.com');
    type(/Email/, 'ana@');
    expect(nextButton()).toBeNull();
  });

  test('Enter on the No thanks button skips instead of submitting the email', () => {
    goToEmailScreen();
    type(/Email/, 'nope');
    fireEvent.keyDown(screen.getByRole('button', { name: 'No thanks' }), { key: 'Enter' });
    expect(screen.queryByText('This email does not look right. Check it or leave it blank.')).toBeNull();
  });

  test('Enter on a bad email still shows the error', () => {
    goToEmailScreen();
    type(/Email/, 'nope');
    fireEvent.keyDown(screen.getByLabelText(/Email/), { key: 'Enter' });
    expect(screen.getByText('This email does not look right. Check it or leave it blank.')).toBeTruthy();
  });

  test('skipping an invalid email clears the input when returning', () => {
    goToEmailScreen();
    type(/Email/, 'nope');
    fireEvent.keyDown(screen.getByLabelText(/Email/), { key: 'Enter' });
    expect(screen.getByText('This email does not look right. Check it or leave it blank.')).toBeTruthy();
    click('No thanks');
    expect(screen.getByRole('heading', { name: 'Confirm your ride' })).toBeTruthy();
    click('Change something');
    click('Next');
    expect(screen.getByLabelText(/Email/).value).toBe('');
  });

  test('a good email shows on the check screen', () => {
    renderModal();
    goToNameScreen();
    fillName();
    click('Next');
    type(/Email/, 'ana@example.com');
    click('Next');
    expect(screen.getByRole('heading', { name: 'Confirm your ride' })).toBeTruthy();
    expect(screen.queryByText(/App link/)).toBeNull();
    expect(screen.queryByText(/ana@example.com/)).toBeNull();
  });
});

describe('check screen', () => {
  test('repeats what was typed with a formatted phone', () => {
    renderModal();
    goToCheck();
    expect(rowText('Name: Ana Diaz')).toBeTruthy();
    expect(rowText('Phone: (716) 555-0123')).toBeTruthy();
    expect(rowText('Going to: Tops')).toBeTruthy();
  });
});

describe('summoning the shuttle', () => {
  test('trims a supplied email in the request', async () => {
    requestWalkUp.mockResolvedValue({ id: 'r1' });
    renderModal();
    goToNameScreen();
    fillName();
    click('Next');
    type(/Email/, '  ana@example.com  ');
    click('Next');
    click('Summon Shuttle');
    await waitFor(() => expect(requestWalkUp).toHaveBeenCalledTimes(1));
    expect(requestWalkUp.mock.calls[0][0].email).toBe('ana@example.com');
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith({ hasEmail: true, datetime: undefined }));
  });

  test('skipping after entering an email clears it from the request', async () => {
    requestWalkUp.mockResolvedValue({ id: 'r1' });
    renderModal();
    goToNameScreen();
    fillName();
    click('Next');
    type(/Email/, 'ana@example.com');
    click('No thanks');
    click('Summon Shuttle');
    await waitFor(() => expect(requestWalkUp).toHaveBeenCalledTimes(1));
    expect(requestWalkUp.mock.calls[0][0].email).toBeUndefined();
  });

  test('success reports whether an email was given', async () => {
    requestWalkUp.mockResolvedValue({ id: 'r1' });
    renderModal();
    goToCheck();
    click('Summon Shuttle');
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith({ hasEmail: false, datetime: undefined }));
    const sent = requestWalkUp.mock.calls[0][0];
    expect(sent.phone).toBe('7165550123');
    expect(sent.firstName).toBe('Ana');
    expect(sent.idempotencyKey).toBeTruthy();
  });

  test('a gate refusal shows the server text', async () => {
    requestWalkUp.mockRejectedValue(
      new RideRequestError('The NFTA Community Shuttle is closed at that time.', { status: 409, code: 'SERVICE_CLOSED' })
    );
    renderModal();
    goToCheck();
    click('Summon Shuttle');
    expect(await screen.findByRole('heading', { name: 'The shuttle cannot come right now' })).toBeTruthy();
    expect(screen.getByText('The NFTA Community Shuttle is closed at that time.')).toBeTruthy();
    click('See other ways to go');
    expect(onClose).toHaveBeenCalled();
  });

  test('a 409 KIOSK_NO_LOCATION answer shows the not-set-up words in English', async () => {
    requestWalkUp.mockRejectedValue(
      new RideRequestError('server words', { status: 409, code: 'KIOSK_NO_LOCATION' })
    );
    renderModal();
    goToCheck();
    click('Summon Shuttle');
    expect(await screen.findByText('This kiosk is not set up for booking yet. Please ask for help.')).toBeTruthy();
    expect(screen.queryByText('server words')).toBeNull();
  });

  test('a 409 KIOSK_NO_LOCATION answer shows the not-set-up words in Spanish', async () => {
    store.uiStore.ui = { ...store.uiStore.ui, language: 'es' };
    requestWalkUp.mockRejectedValue(
      new RideRequestError('server words', { status: 409, code: 'KIOSK_NO_LOCATION' })
    );
    renderModal();
    click(/Usar mi nombre/);
    type('Nombre', 'Ana');
    type('Apellido', 'Diaz');
    type('Número de teléfono', '7165550123');
    click('Siguiente');
    click('No, gracias');
    click('Llamar al autobús');
    expect(await screen.findByText('Este quiosco todavía no está listo para reservar. Pida ayuda.')).toBeTruthy();
  });

  test('after a KIOSK_NO_LOCATION answer the next try is a fresh booking, as for other refusals', async () => {
    requestWalkUp.mockRejectedValueOnce(
      new RideRequestError('x', { status: 409, code: 'KIOSK_NO_LOCATION' })
    );
    renderModal();
    goToCheck();
    click('Summon Shuttle');
    await screen.findByText('This kiosk is not set up for booking yet. Please ask for help.');
    expect(requestWalkUp).toHaveBeenCalledTimes(1);
    expect(requestWalkUp.mock.calls[0][0].idempotencyKey).toBeTruthy();
  });

  test('the pickup row on the check screen uses the pickup line swap function', () => {
    pickupSwap.mockReturnValue('Door 4 by the carts');
    renderModal();
    goToCheck();
    expect(rowText('Pickup: Door 4 by the carts')).toBeTruthy();
  });

  test('a uniform 400 shows the could-not-book screen', async () => {
    requestWalkUp.mockRejectedValue(new RideRequestError('invalid pin', { status: 400 }));
    renderModal();
    goToCheck();
    click('Summon Shuttle');
    expect(await screen.findByRole('heading', { name: 'We could not book this ride' })).toBeTruthy();
  });

  test('the could-not-book screen has a tap-to-call link for the Call Center', async () => {
    requestWalkUp.mockRejectedValue(new RideRequestError('invalid pin', { status: 400 }));
    renderModal();
    goToCheck();
    click('Summon Shuttle');
    const link = await screen.findByRole('link', { name: 'Call the Call Center at 716-888-4600' });
    expect(link.getAttribute('href')).toBe('tel:+17168884600');
    expect(link.textContent).toBe('716-888-4600');
  });

  test('the phone line is left out when no number is set', async () => {
    const saved = config.CALL_CENTER_PHONE;
    config.CALL_CENTER_PHONE = { display: '', tel: '' };
    try {
      requestWalkUp.mockRejectedValue(new RideRequestError('invalid pin', { status: 400 }));
      renderModal();
      goToCheck();
      click('Summon Shuttle');
      await screen.findByRole('heading', { name: 'We could not book this ride' });
      expect(screen.queryByRole('link')).toBeNull();
    } finally {
      config.CALL_CENTER_PHONE = saved;
    }
  });

  test('the phone line is only on the could-not-book screen', async () => {
    requestWalkUp.mockRejectedValue(new RideRequestError('too many', { status: 429, code: 'TRY_LATER' }));
    renderModal();
    goToCheck();
    click('Summon Shuttle');
    await screen.findByRole('heading', { name: 'Please wait' });
    expect(screen.queryByRole('link')).toBeNull();
  });

  test('a 429 shows Please wait', async () => {
    requestWalkUp.mockRejectedValue(new RideRequestError('too many', { status: 429, code: 'TRY_LATER' }));
    renderModal();
    goToCheck();
    click('Summon Shuttle');
    expect(await screen.findByRole('heading', { name: 'Please wait' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  test('a closed shuttle is refused before anything is sent', async () => {
    verdict.mockResolvedValue('unavailable');
    renderModal();
    goToCheck();
    click('Summon Shuttle');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Summon Shuttle' })).toBeTruthy());
    expect(requestWalkUp).not.toHaveBeenCalled();
  });

  test('no answer, then Try again anyway reuses the same key', async () => {
    requestWalkUp
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValueOnce({ id: 'r1' });
    renderModal({ requestTimeoutMs: 30 });
    goToCheck();
    click('Summon Shuttle');
    expect(await screen.findByText('We could not confirm your ride. Please check before you try again.')).toBeTruthy();
    click('Try again anyway');
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(requestWalkUp).toHaveBeenCalledTimes(2);
    expect(requestWalkUp.mock.calls[1][0].idempotencyKey).toBe(requestWalkUp.mock.calls[0][0].idempotencyKey);
  });

  test('a 409 without a code says still being booked and keeps the key', async () => {
    requestWalkUp
      .mockRejectedValueOnce(new RideRequestError('still', { status: 409, retryable: true }))
      .mockResolvedValueOnce({ id: 'r1' });
    renderModal();
    goToCheck();
    click('Summon Shuttle');
    expect(await screen.findByText(/still being booked/)).toBeTruthy();
    click(/Try again anyway|Summon Shuttle/);
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(requestWalkUp.mock.calls[1][0].idempotencyKey).toBe(requestWalkUp.mock.calls[0][0].idempotencyKey);
  });
});

describe('idle', () => {
  test('two minutes with no touch clears everything and closes', () => {
    vi.useFakeTimers();
    renderModal();
    goToNameScreen();
    fillName();
    act(() => {
      vi.advanceTimersByTime(WALKUP_IDLE_MS + 10);
    });
    expect(onClose).toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Summon the shuttle' })).toBeTruthy();
    goToNameScreen();
    expect(screen.getByLabelText('First name').value).toBe('');
    expect(screen.getByLabelText('Phone number').value).toBe('');
  });

  test('a touch restarts the wait', () => {
    vi.useFakeTimers();
    renderModal();
    act(() => {
      vi.advanceTimersByTime(WALKUP_IDLE_MS - 1000);
    });
    fireEvent.pointerDown(document.body);
    act(() => {
      vi.advanceTimersByTime(WALKUP_IDLE_MS - 1000);
    });
    expect(onClose).not.toHaveBeenCalled();
  });

  test('closing clears the typed values', () => {
    renderModal();
    goToNameScreen();
    fillName();
    click('Close');
    expect(onClose).toHaveBeenCalled();
    expect(store.uiStore.getKeyboardInputValue('walkUpFirst')).toBe('');
  });

  test('closing after entering email clears every field on reopening', () => {
    const view = renderModal();
    goToNameScreen();
    fillName();
    click('Next');
    type('Email (you can leave this blank)', 'ana@example.com');
    click('Close');
    for (const name of ['walkUpFirst', 'walkUpLast', 'walkUpPhone', 'walkUpEmail']) {
      expect(store.uiStore.getKeyboardInputValue(name)).toBe('');
    }
    view.rerender(<div />);
    cleanup();
    renderModal();
    goToNameScreen();
    for (const label of ['First name', 'Last name', 'Phone number']) {
      expect(screen.getByLabelText(label).value).toBe('');
    }
    fillName();
    click('Next');
    expect(screen.getByLabelText('Email (you can leave this blank)').value).toBe('');
  });
});

describe('booking key and leftovers', () => {

  const mountedModal = isOpen => (
    <ChakraProvider><StoreProvider store={store}>
      <WalkUpBookingModal isOpen={isOpen} onClose={onClose} onSuccess={onSuccess} onChoosePin={onChoosePin} requestTimeoutMs={5000} />
    </StoreProvider></ChakraProvider>
  );

  test.each(['availability', 'booking'])('reopening releases the %s lock without stale cleanup unlocking a new attempt', async stage => {
    let finishOld;
    let finishNew;
    if (stage === 'availability') verdict.mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve; }));
    else requestWalkUp.mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve; }));
    requestWalkUp.mockImplementation(() => new Promise(resolve => { finishNew = resolve; }));
    const view = render(mountedModal(true));
    goToCheck();
    click('Summon Shuttle');
    await waitFor(() => expect(stage === 'availability' ? verdict : requestWalkUp).toHaveBeenCalledTimes(1));
    view.rerender(mountedModal(false));
    view.rerender(mountedModal(true));
    goToCheck();
    click('Summon Shuttle');
    await waitFor(() => expect(requestWalkUp).toHaveBeenCalledTimes(stage === 'availability' ? 1 : 2));
    await act(async () => finishOld(stage === 'availability' ? 'available' : { id: 'old' }));
    expect(screen.getByText('Summoning the shuttle...')).toBeTruthy();
    expect(requestWalkUp).toHaveBeenCalledTimes(stage === 'availability' ? 1 : 2);
    await act(async () => finishNew({ id: 'new' }));
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  test.each([
    new RideRequestError('refused', { status: 400 }),
    new RideRequestError('closed', { code: 'SERVICE_CLOSED' }),
    new RideRequestError('wait', { status: 429 }),
  ])('a refusal after close releases its key', async refusal => {
    let rejectOld;
    requestWalkUp.mockImplementationOnce(() => new Promise((resolve, reject) => { rejectOld = reject; }))
      .mockResolvedValueOnce({ id: 'new' });
    const view = render(mountedModal(true));
    goToCheck();
    click('Summon Shuttle');
    await waitFor(() => expect(requestWalkUp).toHaveBeenCalledTimes(1));
    view.rerender(mountedModal(false));
    await act(async () => rejectOld(refusal));
    view.rerender(mountedModal(true));
    goToCheck();
    click('Summon Shuttle');
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(requestWalkUp.mock.calls[1][0].idempotencyKey).not.toBe(requestWalkUp.mock.calls[0][0].idempotencyKey);
  });

  test('a ride confirmed after the form closed does not block the next rider', async () => {
    let finishOld;
    requestWalkUp.mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve; }))
      .mockResolvedValueOnce({ id: 'next' });
    const view = render(mountedModal(true));
    goToCheck();
    click('Summon Shuttle');
    await waitFor(() => expect(requestWalkUp).toHaveBeenCalledTimes(1));
    view.rerender(mountedModal(false));
    await act(async () => finishOld({ id: 'old' }));
    view.rerender(mountedModal(true));
    goToNameScreen();
    fillName();
    type('First name', 'Bea');
    click('Next');
    click('No thanks');
    click('Summon Shuttle');
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(requestWalkUp).toHaveBeenCalledTimes(2);
    expect(requestWalkUp.mock.calls[1][0].idempotencyKey).not.toBe(requestWalkUp.mock.calls[0][0].idempotencyKey);
  });

  test('different details are sent once the retry window of an unanswered booking has passed', async () => {
    requestWalkUp.mockRejectedValueOnce(new RideRequestError('uncertain', { status: 503, retryable: true }))
      .mockResolvedValueOnce({ id: 'next' });
    renderModal();
    goToCheck();
    click('Summon Shuttle');
    await screen.findByText(/still being booked/);
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now + BOOKING_KEY_MAX_AGE_MS + 1);
    try {
      click('Change something');
      type('First name', 'Bea');
      click('Next');
      click('No thanks');
      click('Try again anyway');
      await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
      expect(requestWalkUp.mock.calls[1][0].idempotencyKey).not.toBe(requestWalkUp.mock.calls[0][0].idempotencyKey);
    } finally {
      clock.mockRestore();
    }
  });

  test('a refusal does not release a key whose other request lost its answer', async () => {
    let rejectOld;
    requestWalkUp.mockImplementationOnce(() => new Promise((resolve, reject) => { rejectOld = reject; }))
      .mockRejectedValueOnce(new RideRequestError('uncertain', { status: 503, retryable: true }))
      .mockResolvedValueOnce({ id: 'r1' });
    const view = render(mountedModal(true));
    goToCheck();
    click('Summon Shuttle');
    await waitFor(() => expect(requestWalkUp).toHaveBeenCalledTimes(1));
    view.rerender(mountedModal(false));
    view.rerender(mountedModal(true));
    goToCheck();
    click('Summon Shuttle');
    await screen.findByText(/still being booked/);
    await act(async () => rejectOld(new RideRequestError('refused', { status: 400 })));
    view.rerender(mountedModal(false));
    view.rerender(mountedModal(true));
    goToCheck();
    click('Summon Shuttle');
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(requestWalkUp.mock.calls[2][0].idempotencyKey).toBe(requestWalkUp.mock.calls[0][0].idempotencyKey);
  });

  test('a refusal after a closed request times out keeps the original key', async () => {
    let rejectOld;
    requestWalkUp.mockImplementationOnce(() => new Promise((resolve, reject) => { rejectOld = reject; }))
      .mockResolvedValueOnce({ id: 'retry' });
    const view = renderModal({ requestTimeoutMs: 30 });
    goToCheck();
    click('Summon Shuttle');
    await waitFor(() => expect(requestWalkUp).toHaveBeenCalledTimes(1));
    click('Close');
    await new Promise(resolve => setTimeout(resolve, 60));
    await act(async () => rejectOld(new RideRequestError('refused', { status: 400 })));
    view.unmount();
    renderModal();
    goToCheck();
    click('Summon Shuttle');
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(requestWalkUp.mock.calls[1][0].idempotencyKey).toBe(requestWalkUp.mock.calls[0][0].idempotencyKey);
  });

  test.each([['First name', 'Bea'], ['Last name', 'Perez'], ['Phone number', '7165559999']])(
    'changing %s after close and reopen cannot send a second request', async (label, value) => {
      requestWalkUp.mockRejectedValue(new RideRequestError('uncertain', { status: 503, retryable: true }));
      const view = render(mountedModal(true));
      goToCheck();
      click('Summon Shuttle');
      await screen.findByText(/still being booked/);
      view.rerender(mountedModal(false));
      view.rerender(mountedModal(true));
      goToNameScreen();
      fillName();
      type(label, value);
      click('Next');
      click('No thanks');
      click('Summon Shuttle');
      await screen.findByRole('heading', { name: 'This tablet is busy' });
      expect(requestWalkUp).toHaveBeenCalledTimes(1);
    }
  );

  test('closing an in-flight request and a refused retry keeps the original key', async () => {
    requestWalkUp.mockImplementationOnce(() => new Promise(() => {}))
      .mockRejectedValueOnce(new RideRequestError('refused', { status: 400 }))
      .mockRejectedValue(new RideRequestError('uncertain', { status: 503, retryable: true }));
    const view = renderModal();
    goToCheck();
    click('Summon Shuttle');
    await waitFor(() => expect(requestWalkUp).toHaveBeenCalledTimes(1));
    click('Close');
    view.unmount();
    renderModal();
    goToCheck();
    click('Summon Shuttle');
    await screen.findByRole('heading', { name: 'We could not book this ride' });
    click('Try again');
    click('Next');
    click('No thanks');
    click('Summon Shuttle');
    await waitFor(() => expect(requestWalkUp).toHaveBeenCalledTimes(3));
    expect(requestWalkUp.mock.calls[2][0].idempotencyKey).toBe(requestWalkUp.mock.calls[0][0].idempotencyKey);
  });

  test('a stale KEY_REUSED blocks the matching booking after reopening', async () => {
    let rejectOld;
    requestWalkUp.mockImplementationOnce(() => new Promise((resolve, reject) => { rejectOld = reject; }));
    const view = renderModal();
    goToCheck();
    click('Summon Shuttle');
    await waitFor(() => expect(requestWalkUp).toHaveBeenCalledTimes(1));
    view.unmount();
    await act(async () => rejectOld(new RideRequestError('reused', { status: 422, code: 'KEY_REUSED' })));
    renderModal();
    goToCheck();
    click('Summon Shuttle');
    await screen.findByRole('heading', { name: 'We could not confirm your ride' });
    expect(requestWalkUp).toHaveBeenCalledTimes(1);
  });

  test('close and reopen after no answer reuses the key for the same details', async () => {
    requestWalkUp.mockImplementationOnce(() => new Promise(() => {})).mockResolvedValueOnce({ id: 'r1' });
    const view = renderModal({ requestTimeoutMs: 30 });
    goToCheck();
    click('Summon Shuttle');
    await screen.findByText(/could not confirm your ride/);
    click('Close');
    view.rerender(<div />);
    cleanup();
    renderModal({ requestTimeoutMs: 30 });
    goToCheck();
    click('Summon Shuttle');
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(requestWalkUp.mock.calls[1][0].idempotencyKey).toBe(requestWalkUp.mock.calls[0][0].idempotencyKey);
  });

  test('a different rider can book after the first booking is confirmed', async () => {
    requestWalkUp.mockResolvedValue({ id: 'ride' });
    renderModal();
    goToCheck();
    click('Summon Shuttle');
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    goToNameScreen();
    fillName();
    type('First name', 'Bea');
    click('Next');
    click('No thanks');
    click('Summon Shuttle');
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(2));
    expect(requestWalkUp.mock.calls[1][0].idempotencyKey).not.toBe(requestWalkUp.mock.calls[0][0].idempotencyKey);
  });

  test.each(['success', 'refusal', 'retryable failure'])('a late %s cannot interrupt editing after a timeout', async outcome => {
    let settleOld;
    requestWalkUp
      .mockImplementationOnce(() => new Promise((resolve, reject) => { settleOld = outcome === 'success' ? resolve : reject; }))
      .mockResolvedValueOnce({ id: 'retry' });
    renderModal({ requestTimeoutMs: 30 });
    goToCheck();
    click('Summon Shuttle');
    await screen.findByText(/could not confirm your ride/);
    click('Change something');
    await act(async () => {
      settleOld(outcome === 'success' ? { id: 'old', datetime: 1700000000000 } : new RideRequestError('old', { status: outcome === 'refusal' ? 400 : 503, retryable: outcome === 'retryable failure' }));
    });
    expect(onSuccess).not.toHaveBeenCalled();
    expect(screen.getByLabelText('First name').value).toBe('Ana');
    click('Next');
    click('No thanks');
    click(/Try again anyway|Summon Shuttle/);
    if (outcome === 'success') {
      await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
      expect(onSuccess).toHaveBeenCalledWith({ hasEmail: false, datetime: 1700000000000 });
      expect(requestWalkUp).toHaveBeenCalledTimes(1);
    } else {
      await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
      expect(requestWalkUp.mock.calls[1][0]).toEqual(requestWalkUp.mock.calls[0][0]);
    }
  });

  test.each(['success', 'refusal', 'retryable failure'])('a late %s cannot take over a newer attempt', async outcome => {
    let settleOld;
    let settleNew;
    requestWalkUp
      .mockImplementationOnce(() => new Promise((resolve, reject) => { settleOld = outcome === 'success' ? resolve : reject; }))
      .mockImplementationOnce(() => new Promise(resolve => { settleNew = resolve; }));
    renderModal({ requestTimeoutMs: 100 });
    goToCheck();
    click('Summon Shuttle');
    await screen.findByText(/could not confirm your ride/);
    click('Try again anyway');
    await waitFor(() => expect(requestWalkUp).toHaveBeenCalledTimes(2));
    expect(requestWalkUp.mock.calls[1][0]).toEqual(requestWalkUp.mock.calls[0][0]);
    await act(async () => {
      settleOld(outcome === 'success' ? { id: 'old' } : new RideRequestError('old', { status: outcome === 'refusal' ? 400 : 503, retryable: outcome === 'retryable failure' }));
    });
    expect(onSuccess).not.toHaveBeenCalled();
    expect(screen.getByText('Summoning the shuttle...')).toBeTruthy();
    await act(async () => settleNew({ id: 'new' }));
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  test('changing destination after an uncertain request is blocked', async () => {
    store.trip.request.destination.stopId = 'stop-1';
    requestWalkUp.mockRejectedValue(new RideRequestError('uncertain', { status: 503, retryable: true }));
    renderModal();
    goToCheck();
    click('Summon Shuttle');
    await screen.findByText(/still being booked/);
    expect(requestWalkUp.mock.calls[0][0].dropoff.stopId).toBe('stop-1');
    store.trip.request.destination.stopId = 'stop-2';
    click('Try again anyway');
    await screen.findByRole('heading', { name: 'We could not confirm your ride' });
    expect(requestWalkUp).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['First name', 'Bea'], ['Last name', 'Perez'], ['Phone number', '7165559999'],
  ])('changing %s after an uncertain request is blocked', async (label, value) => {
    requestWalkUp.mockRejectedValue(new RideRequestError('uncertain', { status: 503, retryable: true }));
    renderModal();
    goToCheck();
    click('Summon Shuttle');
    await screen.findByText(/still being booked/);
    click('Change something');
    type(label, value);
    click('Next');
    click('No thanks');
    click(/Try again anyway|Summon Shuttle/);
    await screen.findByRole('heading', { name: 'We could not confirm your ride' });
    expect(requestWalkUp).toHaveBeenCalledTimes(1);
  });

  test('changing the submitted email after a lost response is blocked', async () => {
    requestWalkUp.mockImplementation(() => new Promise(() => {}));
    renderModal({ requestTimeoutMs: 30 });
    goToNameScreen();
    fillName();
    click('Next');
    type('Email (you can leave this blank)', ' ana@example.com ');
    click('Next');
    click('Summon Shuttle');
    await screen.findByText(/could not confirm your ride/);
    click('Change something');
    click('Next');
    type('Email (you can leave this blank)', 'other@example.com');
    click('Next');
    click(/Try again anyway|Summon Shuttle/);
    await screen.findByRole('heading', { name: 'We could not confirm your ride' });
    expect(requestWalkUp.mock.calls[0][0].email).toBe('ana@example.com');
    expect(requestWalkUp).toHaveBeenCalledTimes(1);
  });

  test('changing language after an uncertain response retries the identical request', async () => {
    requestWalkUp.mockRejectedValue(new RideRequestError('boom', { status: 503, retryable: true }));
    renderModal();
    goToCheck();
    click('Summon Shuttle');
    await screen.findByText(/still being booked/);
    act(() => { store.uiStore.ui = { ...store.uiStore.ui, language: 'es' }; });
    click('Intentar de nuevo de todos modos');
    await waitFor(() => expect(requestWalkUp).toHaveBeenCalledTimes(2));
    expect(requestWalkUp.mock.calls[0][0].language).toBe('en');
    expect(requestWalkUp.mock.calls[1][0]).toEqual(requestWalkUp.mock.calls[0][0]);
  });

  test('KEY_REUSED blocks the same booking after starting over', async () => {
    requestWalkUp.mockRejectedValue(new RideRequestError('x', { status: 422, code: 'KEY_REUSED' }));
    renderModal();
    goToCheck();
    click('Summon Shuttle');
    await screen.findByRole('heading', { name: 'We could not confirm your ride' });
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    click('Start over');
    goToCheck();
    click('Summon Shuttle');
    await screen.findByRole('heading', { name: 'We could not confirm your ride' });
    expect(requestWalkUp).toHaveBeenCalledTimes(1);
  });

  test('an expired uncertain booking gets a fresh key', async () => {
    requestWalkUp.mockRejectedValueOnce(new RideRequestError('uncertain', { status: 503, retryable: true })).mockResolvedValueOnce({ id: 'ride' });
    renderModal();
    goToCheck();
    click('Summon Shuttle');
    await screen.findByText(/still being booked/);
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now + BOOKING_KEY_MAX_AGE_MS + 1);
    try {
      click('Try again anyway');
      await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
      expect(requestWalkUp).toHaveBeenCalledTimes(2);
      expect(requestWalkUp.mock.calls[1][0].idempotencyKey).not.toBe(requestWalkUp.mock.calls[0][0].idempotencyKey);
    } finally {
      clock.mockRestore();
    }
  });

  test.each(['late refusal', 'retry refusal'])('a timeout followed by a %s keeps the original key', async outcome => {
    let rejectFirst;
    requestWalkUp.mockImplementationOnce(() => new Promise((resolve, reject) => { rejectFirst = reject; }));
    if (outcome === 'retry refusal') requestWalkUp.mockRejectedValueOnce(new RideRequestError('refused', { status: 400 }));
    requestWalkUp.mockResolvedValue({ id: 'r1' });
    renderModal({ requestTimeoutMs: 30 });
    goToCheck();
    click('Summon Shuttle');
    await screen.findByText(/could not confirm your ride/);
    if (outcome === 'late refusal') {
      await act(async () => rejectFirst(new RideRequestError('refused', { status: 400 })));
    } else {
      click('Try again anyway');
    }
    await screen.findByRole('heading', { name: 'We could not book this ride' });
    click('Try again');
    click('Next');
    click('No thanks');
    click('Summon Shuttle');
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(requestWalkUp.mock.calls.at(-1)[0]).toEqual(requestWalkUp.mock.calls[0][0]);
  });

  test('returning to the original details after a blocked edit reuses the key', async () => {
    requestWalkUp.mockRejectedValue(new RideRequestError('uncertain', { status: 503, retryable: true }));
    renderModal();
    goToCheck();
    click('Summon Shuttle');
    await screen.findByText(/still being booked/);
    click('Change something');
    type('First name', 'Bea');
    click('Next');
    click('No thanks');
    click(/Try again anyway|Summon Shuttle/);
    await screen.findByRole('heading', { name: 'We could not confirm your ride' });
    click('Start over');
    goToCheck();
    click('Summon Shuttle');
    await waitFor(() => expect(requestWalkUp).toHaveBeenCalledTimes(2));
    expect(requestWalkUp.mock.calls[1][0]).toEqual(requestWalkUp.mock.calls[0][0]);
  });

  test('a definitive refusal clears the key', async () => {
    requestWalkUp
      .mockRejectedValueOnce(new RideRequestError('x', { status: 400 }))
      .mockResolvedValueOnce({ id: 'r1' });
    renderModal();
    goToCheck();
    click('Summon Shuttle');
    await screen.findByRole('heading', { name: 'We could not book this ride' });
    click('Try again');
    click('Next');
    click('No thanks');
    click('Summon Shuttle');
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(requestWalkUp.mock.calls[1][0].idempotencyKey).not.toBe(requestWalkUp.mock.calls[0][0].idempotencyKey);
  });

  test('a generic failure keeps the key', async () => {
    requestWalkUp
      .mockRejectedValueOnce(new RideRequestError('x', { status: 418 }))
      .mockResolvedValueOnce({ id: 'r1' });
    renderModal();
    goToCheck();
    click('Summon Shuttle');
    await screen.findByRole('heading', { name: 'Something went wrong' });
    click('Try again');
    click('Summon Shuttle');
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(requestWalkUp.mock.calls[1][0].idempotencyKey).toBe(requestWalkUp.mock.calls[0][0].idempotencyKey);
  });

  test('I have a PIN wipes what was typed, including the keyboard store', () => {
    renderModal();
    goToNameScreen();
    fillName();
    expect(store.uiStore.getKeyboardInputValue('walkUpPhone')).toBe('7165550123');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    click('I have a PIN');
    expect(onChoosePin).toHaveBeenCalled();
    expect(store.uiStore.getKeyboardInputValue('walkUpFirst')).toBe('');
    expect(store.uiStore.getKeyboardInputValue('walkUpPhone')).toBe('');
  });
});
