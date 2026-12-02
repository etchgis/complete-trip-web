// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ChakraProvider } from '@chakra-ui/react';
import UIStore from '../context/UIStore';
import { StoreProvider } from '../context/RootStore';
import { RideRequestError } from '../services/transport/rideRequestError';
import genLocales from '../models/locales';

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
let formatRideTime;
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
  formatRideTime = module.formatRideTime;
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
afterEach(async () => {
  cleanup();
  clearPendingBooking();
  (await import('../components/VerticalTripPlan/WalkUpBookingModal?reload')).clearPendingBooking();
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
    await screen.findByRole('heading', { name: 'This tablet is busy' });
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
    if (outcome === 'timeout') await screen.findByText('Your ride was not booked. Please try again.');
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
  const lostAnswer = async (outcome, lookupOutcome) => {
    if (outcome === 'timeout') requestWalkUp.mockImplementationOnce(() => new Promise(() => {}));
    else requestWalkUp.mockRejectedValueOnce(new RideRequestError('reused', { status: 422, code: 'KEY_REUSED' }));
    show();
    fill();
    click('Summon Shuttle');
    if (outcome === 'timeout' && lookupOutcome === 'still in progress') await screen.findByText(/could not confirm your ride/);
    else if (outcome === 'timeout') await screen.findByText(/may not be booked yet/);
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
    await lostAnswer(outcome, _name);
    click('Close');
    fill('Bea');
    click('Summon Shuttle');
    await screen.findByRole('heading', { name: 'This tablet is busy' });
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
    expect(lookupWalkUp).toHaveBeenCalledWith({ idempotencyKey: requestWalkUp.mock.calls[0][0].idempotencyKey, signal: expect.any(AbortSignal) });
  });

  test('a key the server closed as not booked is not reused by Try again', async () => {
    lookupWalkUp.mockResolvedValue({ state: 'not_booked' });
    requestWalkUp.mockImplementationOnce(() => new Promise(() => {})).mockResolvedValueOnce({ id: 'ride' });
    show();
    fill();
    click('Summon Shuttle');
    await screen.findByText('Your ride was not booked. Please try again.');
    fireEvent.click(document.querySelector('[data-test-id="walkup-call"]'));
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(requestWalkUp.mock.calls[1][0].idempotencyKey).not.toBe(requestWalkUp.mock.calls[0][0].idempotencyKey);
  });

  test('after a reload the stored key holds only the key and stays held after a refusal', async () => {
    requestWalkUp.mockImplementationOnce(() => new Promise(() => {}))
      .mockRejectedValueOnce(new RideRequestError('reused', { status: 422, code: 'KEY_REUSED' }))
      .mockResolvedValueOnce({ id: 'next ride' });
    show();
    fill();
    click('Summon Shuttle');
    await screen.findByText(/could not confirm your ride/);
    const stored = localStorage.getItem('kioskWalkUpPendingKeys');
    expect(Object.keys(JSON.parse(stored)[0]).sort()).toEqual(['blocked', 'key', 'ts']);
    // Check for the whole phone number: the random key is hex and can contain '716' by chance.
    expect(stored).not.toMatch(/Ana|Diaz|7165550123|\(716\)/);
    cleanup();
    Modal = (await import('../components/VerticalTripPlan/WalkUpBookingModal?reload')).default;
    lookupWalkUp.mockResolvedValue({ state: 'booked', ride: { id: 'earlier ride' } });
    show();
    fill('Bea');
    click('Summon Shuttle');
    await screen.findByRole('heading', { name: 'Please ask for help' });
    expect(requestWalkUp).toHaveBeenCalledTimes(2);
    expect(JSON.parse(localStorage.getItem('kioskWalkUpPendingKeys'))[0].key).toBe(requestWalkUp.mock.calls[0][0].idempotencyKey);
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
    await screen.findByRole('heading', { name: 'Please ask for help' });
    expect(requestWalkUp.mock.calls[1][0].idempotencyKey).toBe(requestWalkUp.mock.calls[0][0].idempotencyKey);
    expect(onSuccess).not.toHaveBeenCalled();
  });
});

describe('a rider who comes back after a reload', () => {
  // A small stand-in for the server: the first request books and then loses its
  // answer; a request on a known key replays the same ride if the details match
  // and is refused if they do not; a new key books a new ride.
  const server = () => {
    const booked = new Map();
    let calls = 0;
    requestWalkUp.mockImplementation(request => {
      calls += 1;
      const known = booked.get(request.idempotencyKey);
      if (known) {
        if (known.firstName !== request.firstName) return Promise.reject(new RideRequestError('reused', { status: 422, code: 'KEY_REUSED' }));
        return Promise.resolve(known.ride);
      }
      booked.set(request.idempotencyKey, { firstName: request.firstName, ride: { id: `ride ${booked.size + 1}`, datetime: 1700000000000 } });
      return calls === 1 ? new Promise(() => {}) : Promise.resolve(booked.get(request.idempotencyKey).ride);
    });
    // The lookup cannot be reached until the tablet reloads.
    let online = false;
    lookupWalkUp.mockImplementation(({ idempotencyKey }) => (!online ? Promise.reject(new Error('offline')) : Promise.resolve(
      booked.has(idempotencyKey) ? { state: 'booked', ride: booked.get(idempotencyKey).ride } : { state: 'not_booked' })));
    booked.goOnline = () => { online = true; };
    return booked;
  };
  const reload = async booked => {
    booked.goOnline();
    cleanup();
    Modal = (await import('../components/VerticalTripPlan/WalkUpBookingModal?reload')).default;
  };

  test('the same details after a reload get the same ride and one booking', async () => {
    const booked = server();
    show();
    fill();
    click('Summon Shuttle');
    await screen.findByText(/may not be booked yet/);
    await reload(booked);
    show();
    fill();
    click('Summon Shuttle');
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(booked.size).toBe(1);
    expect(requestWalkUp.mock.calls[1][0].idempotencyKey).toBe(requestWalkUp.mock.calls[0][0].idempotencyKey);
    expect(onSuccess).toHaveBeenCalledWith({ hasEmail: false, datetime: 1700000000000 });
  });

  test('other details after a reload stop when the saved key was booked', async () => {
    const booked = server();
    show();
    fill();
    click('Summon Shuttle');
    await screen.findByText(/may not be booked yet/);
    await reload(booked);
    show();
    fill('Bea');
    click('Summon Shuttle');
    await screen.findByRole('heading', { name: 'Please ask for help' });
    expect(booked.size).toBe(1);
    expect(requestWalkUp).toHaveBeenCalledTimes(2);
    expect(onSuccess).not.toHaveBeenCalled();
  });
});

describe('what the rider reads when the server says the ride was not booked', () => {
  test.each([
    ['a server error', () => requestWalkUp.mockRejectedValueOnce(new RideRequestError('failed', { status: 503, retryable: true }))],
    ['no answer', () => requestWalkUp.mockImplementationOnce(() => new Promise(() => {}))],
  ])('after %s the rider is told the ride was not booked', async (_name, fail) => {
    fail();
    lookupWalkUp.mockResolvedValue({ state: 'not_booked' });
    show();
    fill();
    click('Summon Shuttle');
    await screen.findByText('Your ride was not booked. Please try again.');
    expect(screen.queryByText(/still being booked/)).toBeNull();
    expect(screen.queryByText(/could not confirm/)).toBeNull();
  });

  test('a late reply does not change that message back', async () => {
    let lateFail;
    requestWalkUp.mockImplementationOnce(() => new Promise((resolve, reject) => { lateFail = reject; }));
    lookupWalkUp.mockResolvedValue({ state: 'not_booked' });
    show();
    fill();
    click('Summon Shuttle');
    await screen.findByText('Your ride was not booked. Please try again.');
    lateFail(new RideRequestError('failed', { status: 503, retryable: true }));
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(screen.getByText('Your ride was not booked. Please try again.')).toBeTruthy();
    expect(screen.queryByText(/still being booked/)).toBeNull();
  });
});

describe('the next rider never reads an earlier rider result', () => {
  test('while the tablet checks, and when it cannot tell, the message is neutral', async () => {
    requestWalkUp.mockImplementationOnce(() => new Promise(() => {}));
    lookupWalkUp.mockResolvedValueOnce({ state: 'in_progress' });
    show();
    fill();
    click('Summon Shuttle');
    await screen.findByText(/could not confirm your ride/);
    click('Close');
    lookupWalkUp.mockImplementation(() => new Promise(() => {}));
    fill('Bea');
    click('Summon Shuttle');
    await screen.findByText('This tablet is checking the last ride. Please wait a moment.');
    await screen.findByRole('heading', { name: 'This tablet is busy' });
    expect(screen.queryByText(/could not confirm/)).toBeNull();
    expect(requestWalkUp).toHaveBeenCalledTimes(1);
  });
});

describe('the ride time', () => {
  test('is shown as a clock time, or not at all', () => {
    expect(formatRideTime(1700000000000, 'en')).toMatch(/^\d{1,2}:\d{2}\s?(AM|PM)$/);
    expect(formatRideTime(undefined, 'en')).toBe('');
    // The sentence adds its own period, so the time must not end with one.
    expect(formatRideTime(1700000000000, 'es')).not.toMatch(/\.$/);
  });
});

describe('a saved key that belongs to another rider', () => {
  // Rider A's ride was booked on the saved key. Rider B comes to the tablet after
  // a reload; B's request on that key is refused or lost.
  test.each([
    ['a server error', () => requestWalkUp.mockRejectedValueOnce(new RideRequestError('failed', { status: 503, retryable: true }))],
    ['no answer', () => requestWalkUp.mockImplementationOnce(() => new Promise(() => {}))],
  ])('after %s, rider B is never shown rider A booked ride', async (_name, failB) => {
    requestWalkUp.mockImplementationOnce(() => new Promise(() => {}));
    show();
    fill();
    click('Summon Shuttle');
    await screen.findByText(/could not confirm your ride/);
    cleanup();
    Modal = (await import('../components/VerticalTripPlan/WalkUpBookingModal?reload')).default;
    lookupWalkUp.mockResolvedValue({ state: 'booked', ride: { id: 'ride of A', datetime: 1700000000000 } });
    failB();
    show();
    fill('Bea');
    click('Summon Shuttle');
    await waitFor(() => expect(requestWalkUp).toHaveBeenCalledTimes(2));
    await screen.findByText(/could not confirm your ride|still being booked/);
    expect(onSuccess).not.toHaveBeenCalled();
    expect(screen.queryByText(/was booked/)).toBeNull();
  });

  test('the same rider with another email and language after a reload gets the one ride', async () => {
    const ride = { id: 'ride of A', datetime: 1700000000000 };
    requestWalkUp.mockImplementationOnce(() => new Promise(() => {})).mockResolvedValueOnce(ride);
    show();
    fill();
    click('Summon Shuttle');
    await screen.findByText(/could not confirm your ride/);
    cleanup();
    Modal = (await import('../components/VerticalTripPlan/WalkUpBookingModal?reload')).default;
    lookupWalkUp.mockResolvedValue({ state: 'booked', ride });
    show();
    fill();
    click('Summon Shuttle');
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(requestWalkUp).toHaveBeenCalledTimes(2);
    expect(requestWalkUp.mock.calls[1][0].idempotencyKey).toBe(requestWalkUp.mock.calls[0][0].idempotencyKey);
  });
});


describe('a refused key saved across a reload', () => {
  test.each([401, 503])('stops and holds the key when lookup returns %s', async status => {
    localStorage.setItem('kioskWalkUpPendingKeys', JSON.stringify([{ key: 'saved-key', ts: Date.now() }]));
    lookupWalkUp.mockResolvedValueOnce({ state: 'in_progress' })
      .mockRejectedValueOnce(new RideRequestError('lookup failed', { status }));
    requestWalkUp.mockRejectedValueOnce(new RideRequestError('reused', { status: 422, code: 'KEY_REUSED' }));
    show();
    fill('Bea');
    click('Summon Shuttle');
    await screen.findByRole('heading', { name: 'Please ask for help' });
    expect(screen.getByText('We could not confirm this ride. Please ask for help. Do not book again.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Start over' })).toBeTruthy();
    expect(document.querySelector('[data-test-id="walkup-help-phone"]')).toBeTruthy();
    expect(requestWalkUp).toHaveBeenCalledTimes(1);
    expect(JSON.parse(localStorage.getItem('kioskWalkUpPendingKeys'))[0].key).toBe('saved-key');
  });

  test('a booked refused key stays held after another reload', async () => {
    localStorage.setItem('kioskWalkUpPendingKeys', JSON.stringify([{ key: 'saved-key', ts: Date.now() }]));
    lookupWalkUp.mockResolvedValue({ state: 'booked', ride: { id: 'earlier ride' } });
    requestWalkUp.mockRejectedValueOnce(new RideRequestError('reused', { status: 422, code: 'KEY_REUSED' }));
    show();
    fill('Bea');
    click('Summon Shuttle');
    await screen.findByRole('heading', { name: 'Please ask for help' });
    cleanup();
    Modal = (await import('../components/VerticalTripPlan/WalkUpBookingModal?reload')).default;
    show();
    fill('Cam');
    click('Summon Shuttle');
    await screen.findByRole('heading', { name: 'This tablet is busy' });
    expect(requestWalkUp).toHaveBeenCalledTimes(1);
    expect(JSON.parse(localStorage.getItem('kioskWalkUpPendingKeys'))[0].key).toBe('saved-key');
  });

  test('a clear not booked answer allows one booking on a new key', async () => {
    localStorage.setItem('kioskWalkUpPendingKeys', JSON.stringify([{ key: 'saved-key', ts: Date.now() }]));
    lookupWalkUp.mockResolvedValueOnce({ state: 'in_progress' }).mockResolvedValueOnce({ state: 'not_booked' });
    requestWalkUp.mockRejectedValueOnce(new RideRequestError('reused', { status: 422, code: 'KEY_REUSED' }))
      .mockResolvedValueOnce({ id: 'new ride' });
    show();
    fill('Bea');
    click('Summon Shuttle');
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(requestWalkUp).toHaveBeenCalledTimes(2);
    expect(requestWalkUp.mock.calls[0][0].idempotencyKey).toBe('saved-key');
    expect(requestWalkUp.mock.calls[1][0].idempotencyKey).not.toBe('saved-key');
  });

  test('the stop message is available in both languages', () => {
    const copy = genLocales().walkUp;
    expect(copy.en.adoptedRefusalTitle).toBe('Please ask for help');
    expect(copy.en.adoptedRefusalText).toBe('We could not confirm this ride. Please ask for help. Do not book again.');
    expect(copy.es.adoptedRefusalTitle).toBe('Pida ayuda');
    expect(copy.es.adoptedRefusalText).toBe('No pudimos confirmar este viaje. Pida ayuda. No haga otra reserva.');
  });
});
