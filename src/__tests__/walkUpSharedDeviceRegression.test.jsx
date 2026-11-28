// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ChakraProvider } from '@chakra-ui/react';
import UIStore from '../context/UIStore';
import { StoreProvider } from '../context/RootStore';
import { RideRequestError } from '../services/transport/rideRequestError';

const requestWalkUp = vi.fn();
const lookupWalkUp = vi.fn();
vi.mock('../services/transport/rides', async () => {
  const errors = await import('../services/transport/rideRequestError');
  return { default: { requestWalkUp: (...args) => requestWalkUp(...args), lookupWalkUp: (...args) => lookupWalkUp(...args) }, ...errors };
});
vi.mock('../hooks/useServiceAvailability', () => ({
  checkServiceAvailability: () => Promise.resolve('available'),
}));

let Modal;
let clearPendingBooking;
let maxAge;
let store;
let onSuccess;

const click = name => fireEvent.click(screen.getByRole('button', { name }));
const fill = (first = 'Ana') => {
  click(/Use my name and phone number/);
  for (const [label, value] of [['First name', first], ['Last name', 'Diaz'], ['Phone number', '7165550123']]) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  }
  click('Next');
  click('No thanks');
};
const show = () => render(
  <ChakraProvider><StoreProvider store={store}>
    <Modal isOpen onClose={vi.fn()} onSuccess={onSuccess} onChoosePin={vi.fn()} requestTimeoutMs={30} />
  </StoreProvider></ChakraProvider>
);
const loadModal = async () => {
  const module = await import('../components/VerticalTripPlan/WalkUpBookingModal');
  Modal = module.default;
  clearPendingBooking = module.clearPendingBooking;
  maxAge = module.BOOKING_KEY_MAX_AGE_MS;
};

beforeEach(async () => {
  await loadModal();
  clearPendingBooking();
  requestWalkUp.mockReset();
  lookupWalkUp.mockReset();
  // Unless a test says otherwise the server reports the booking as unfinished.
  lookupWalkUp.mockResolvedValue({ state: 'in_progress' });
  onSuccess = vi.fn();
  const uiStore = new UIStore({});
  uiStore.ux = 'kiosk';
  store = { uiStore, trip: { request: { destination: { title: 'Tops', address: '1 Main St', point: { lat: 42.9, lng: -78.8 } } } } };
});
afterEach(() => {
  cleanup();
  clearPendingBooking();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

describe('retry state across a reload', () => {
  test('an unanswered booking retains its key after the application reloads', async () => {
    requestWalkUp.mockImplementationOnce(() => new Promise(() => {})).mockResolvedValueOnce({ id: 'ride' });
    show();
    fill();
    click('Summon Shuttle');
    await screen.findByText(/could not confirm your ride/);
    const originalKey = requestWalkUp.mock.calls[0][0].idempotencyKey;
    cleanup();
    Modal = (await import('../components/VerticalTripPlan/WalkUpBookingModal?reload')).default;
    show();
    fill();
    click('Summon Shuttle');
    await waitFor(() => expect(requestWalkUp).toHaveBeenCalledTimes(2));
    expect(requestWalkUp.mock.calls[1][0].idempotencyKey).toBe(originalKey);
  });

  test('a KEY_REUSED response stays blocked after the application reloads', async () => {
    requestWalkUp.mockRejectedValueOnce(new RideRequestError('reused', { status: 422, code: 'KEY_REUSED' })).mockResolvedValueOnce({ id: 'ride' });
    show();
    fill();
    click('Summon Shuttle');
    await screen.findByRole('heading', { name: 'We could not confirm your ride' });
    cleanup();
    Modal = (await import('../components/VerticalTripPlan/WalkUpBookingModal?reload')).default;
    show();
    fill();
    click('Summon Shuttle');
    await screen.findByRole('heading', { name: 'We could not confirm your ride' });
    expect(requestWalkUp).toHaveBeenCalledTimes(1);
  });
});

describe('the next rider on a shared device', () => {
  test.each(['timeout', 'KEY_REUSED', 'expired'])('a different rider can book after an earlier %s', async outcome => {
    // Only the server's answer frees the tablet before the retry window ends.
    // The KEY_REUSED ride belongs to someone else, so it is freed, never shown.
    if (outcome === 'timeout') lookupWalkUp.mockResolvedValue({ state: 'not_booked' });
    if (outcome === 'KEY_REUSED') lookupWalkUp.mockResolvedValue({ state: 'booked', ride: { id: 'someone else' } });
    if (outcome === 'timeout') requestWalkUp.mockImplementationOnce(() => new Promise(() => {}));
    else if (outcome === 'KEY_REUSED') requestWalkUp.mockRejectedValueOnce(new RideRequestError('reused', { status: 422, code: 'KEY_REUSED' }));
    else requestWalkUp.mockRejectedValueOnce(new RideRequestError('uncertain', { status: 503, retryable: true }));
    requestWalkUp.mockResolvedValueOnce({ id: 'next ride' });
    show();
    fill();
    click('Summon Shuttle');
    if (outcome === 'timeout') await screen.findByText(/could not confirm your ride/);
    else if (outcome === 'KEY_REUSED') await screen.findByRole('heading', { name: 'We could not confirm your ride' });
    else {
      await screen.findByText(/still being booked/);
      const now = Date.now();
      vi.spyOn(Date, 'now').mockImplementation(() => now + maxAge + 1);
    }
    click('Close');
    fill('Bea');
    click('Summon Shuttle');
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(requestWalkUp).toHaveBeenCalledTimes(2);
    expect(requestWalkUp.mock.calls[1][0].idempotencyKey).not.toBe(requestWalkUp.mock.calls[0][0].idempotencyKey);
  });
});

describe('the tablet stays blocked unless the server gives a clear answer', () => {
  const lostAnswer = async outcome => {
    if (outcome === 'timeout') requestWalkUp.mockImplementationOnce(() => new Promise(() => {}));
    else requestWalkUp.mockRejectedValueOnce(new RideRequestError('reused', { status: 422, code: 'KEY_REUSED' }));
    show();
    fill();
    click('Summon Shuttle');
    if (outcome === 'timeout') await screen.findByText(/could not confirm your ride/);
    else await screen.findByRole('heading', { name: 'We could not confirm your ride' });
  };

  test.each([
    ['timeout', 'still in progress', () => lookupWalkUp.mockResolvedValue({ state: 'in_progress' })],
    ['timeout', 'no answer', () => lookupWalkUp.mockRejectedValue(new Error('offline'))],
    ['timeout', 'a lookup that never answers', () => lookupWalkUp.mockImplementation(() => new Promise(() => {}))],
    ['KEY_REUSED', 'still in progress', () => lookupWalkUp.mockResolvedValue({ state: 'in_progress' })],
    ['KEY_REUSED', 'no answer', () => lookupWalkUp.mockRejectedValue(new Error('offline'))],
  ])('a different rider cannot book after %s with %s', async (outcome, _name, answer) => {
    answer();
    await lostAnswer(outcome);
    click('Close');
    fill('Bea');
    click('Summon Shuttle');
    await screen.findByRole('heading', { name: 'We could not confirm your ride' });
    expect(requestWalkUp).toHaveBeenCalledTimes(1);
    expect(onSuccess).not.toHaveBeenCalled();
  });

  test('a ride the server says was booked finishes the same rider without a second request', async () => {
    lookupWalkUp.mockResolvedValue({ state: 'booked', ride: { id: 'ride' } });
    requestWalkUp.mockImplementationOnce(() => new Promise(() => {}));
    show();
    fill();
    click('Summon Shuttle');
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(requestWalkUp).toHaveBeenCalledTimes(1);
    expect(lookupWalkUp).toHaveBeenCalledWith({ idempotencyKey: requestWalkUp.mock.calls[0][0].idempotencyKey });
  });

  test('a key the server closed as not booked is not reused by Try again', async () => {
    lookupWalkUp.mockResolvedValue({ state: 'not_booked' });
    requestWalkUp.mockImplementationOnce(() => new Promise(() => {})).mockResolvedValueOnce({ id: 'ride' });
    show();
    fill();
    click('Summon Shuttle');
    await screen.findByText(/could not confirm your ride/);
    fireEvent.click(document.querySelector('[data-test-id="walkup-call"]'));
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(requestWalkUp.mock.calls[1][0].idempotencyKey).not.toBe(requestWalkUp.mock.calls[0][0].idempotencyKey);
  });

  test('after a reload a clear answer frees a different rider, and the stored key holds only the key', async () => {
    requestWalkUp.mockImplementationOnce(() => new Promise(() => {})).mockResolvedValueOnce({ id: 'next ride' });
    show();
    fill();
    click('Summon Shuttle');
    await screen.findByText(/could not confirm your ride/);
    const stored = localStorage.getItem('kioskWalkUpPendingKeys');
    expect(Object.keys(JSON.parse(stored)[0]).sort()).toEqual(['blocked', 'key', 'ts']);
    expect(stored).not.toMatch(/Ana|Diaz|716/);
    cleanup();
    Modal = (await import('../components/VerticalTripPlan/WalkUpBookingModal?reload')).default;
    lookupWalkUp.mockResolvedValue({ state: 'booked', ride: { id: 'earlier ride' } });
    show();
    fill('Bea');
    click('Summon Shuttle');
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(requestWalkUp.mock.calls[1][0].idempotencyKey).not.toBe(requestWalkUp.mock.calls[0][0].idempotencyKey);
  });

  test('after a reload with no clear answer, different details are sent on the stored key and the server decides', async () => {
    requestWalkUp.mockImplementationOnce(() => new Promise(() => {}))
      .mockRejectedValueOnce(new RideRequestError('reused', { status: 422, code: 'KEY_REUSED' }));
    show();
    fill();
    click('Summon Shuttle');
    await screen.findByText(/could not confirm your ride/);
    cleanup();
    Modal = (await import('../components/VerticalTripPlan/WalkUpBookingModal?reload')).default;
    show();
    fill('Bea');
    click('Summon Shuttle');
    await screen.findByRole('heading', { name: 'We could not confirm your ride' });
    expect(requestWalkUp.mock.calls[1][0].idempotencyKey).toBe(requestWalkUp.mock.calls[0][0].idempotencyKey);
    expect(onSuccess).not.toHaveBeenCalled();
  });
});
