// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ChakraProvider } from '@chakra-ui/react';
import UIStore from '../context/UIStore';
import { StoreProvider } from '../context/RootStore';
import genLocales from '../models/locales';
import { RideRequestError } from '../services/transport/rideRequestError';

const requestWalkUp = vi.fn();
const lookupWalkUp = vi.fn();
vi.mock('../services/transport/rides', async () => {
  const errors = await import('../services/transport/rideRequestError');
  return { default: { requestWalkUp: (...args) => requestWalkUp(...args), lookupWalkUp: (...args) => lookupWalkUp(...args) }, ...errors };
});
vi.mock('../hooks/useServiceAvailability', () => ({
  readServiceAvailability: () => Promise.resolve({ verdict: 'available', availability: null }),
}));

let Modal;
let clearPendingBooking;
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
const show = (props = {}) => render(
  <ChakraProvider><StoreProvider store={store}>
    <Modal
      isOpen
      onClose={vi.fn()}
      onSuccess={onSuccess}
      onChoosePin={vi.fn()}
      requestTimeoutMs={30}
      offlinePollMs={20}
      offlineHelpMs={1500}
      {...props}
    />
  </StoreProvider></ChakraProvider>
);

const OFFLINE_TEXT = /Your ride may not be booked yet\. Please wait here\. We will check for you\./;
const STILL_OFFLINE = /Still no connection/;

// A stand-in for the store network and the ride server. While the network is
// down no call reaches the server. A booking on a known key replays its ride.
const makeWorld = () => {
  const world = { up: true, booked: new Map(), posts: 0, lookups: 0, held: null };
  const lost = () => new RideRequestError('Failed to fetch', { retryable: true });
  const book = request => {
    if (!world.booked.has(request.idempotencyKey)) {
      world.booked.set(request.idempotencyKey, { id: `ride ${world.booked.size + 1}`, datetime: 1700000000000 });
    }
    return world.booked.get(request.idempotencyKey);
  };
  // mode: 'drop' = the request never reaches the server; 'lose' = the server
  // books and the reply is lost; 'hang' = the request waits and reaches the
  // server when the network returns.
  world.mode = 'drop';
  requestWalkUp.mockImplementation(request => {
    if (!world.up) {
      if (world.mode === 'hang') {
        return new Promise(resolve => { world.held = () => { world.posts += 1; resolve(book(request)); }; });
      }
      if (world.mode === 'lose') { world.posts += 1; book(request); }
      return Promise.reject(lost());
    }
    world.posts += 1;
    return Promise.resolve(book(request));
  });
  lookupWalkUp.mockImplementation(({ idempotencyKey }) => {
    world.lookups += 1;
    if (!world.up) return Promise.reject(lost());
    return Promise.resolve(world.booked.has(idempotencyKey)
      ? { state: 'booked', ride: world.booked.get(idempotencyKey) }
      : { state: 'not_booked' });
  });
  world.restore = () => { world.up = true; if (world.held) { const held = world.held; world.held = null; held(); } };
  return world;
};

const dropAndSummon = async (world, mode) => {
  world.up = false;
  world.mode = mode;
  show();
  fill();
  click('Summon Shuttle');
  await screen.findByText(OFFLINE_TEXT);
};

beforeEach(async () => {
  const module = await import('../components/VerticalTripPlan/WalkUpBookingModal');
  Modal = module.default;
  clearPendingBooking = module.clearPendingBooking;
  clearPendingBooking();
  requestWalkUp.mockReset();
  lookupWalkUp.mockReset();
  onSuccess = vi.fn();
  const uiStore = new UIStore({});
  uiStore.ux = 'kiosk';
  store = { uiStore, trip: { request: { destination: { title: 'Tops', address: '1 Main St', point: { lat: 42.9, lng: -78.8 } } } } };
});
afterEach(() => {
  cleanup();
  clearPendingBooking();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('the network drops in the middle of a booking', () => {
  test('a second drop after an in-progress answer reaches help', async () => {
    const world = makeWorld();
    world.up = false;
    show({ offlineHelpMs: 250 });
    fill();
    click('Summon Shuttle');
    await screen.findByText(OFFLINE_TEXT);
    lookupWalkUp.mockResolvedValueOnce({ state: 'in_progress' });
    fireEvent(window, new Event('online'));
    await screen.findByText(/still being booked/);
    click('Try again anyway');
    await screen.findByText(OFFLINE_TEXT);
    await screen.findByText(STILL_OFFLINE, {}, { timeout: 3000 });
  });

  test.each([401, 503, 200])('lookup error %s reaches the help path', async status => {
    requestWalkUp.mockRejectedValue(new RideRequestError('offline', { retryable: true }));
    lookupWalkUp.mockRejectedValue(new RideRequestError('lookup failed', { status, retryable: true }));
    show({ offlineHelpMs: 200 });
    fill();
    click('Summon Shuttle');
    await screen.findByText(OFFLINE_TEXT);
    await screen.findByText(STILL_OFFLINE, {}, { timeout: 3000 });
  });

  test('timed out and closed lookups abort and do not overlap', async () => {
    requestWalkUp.mockRejectedValue(new RideRequestError('offline', { retryable: true }));
    let active = 0;
    let maxActive = 0;
    const signals = [];
    vi.stubGlobal('fetch', vi.fn((url, { signal }) => new Promise((resolve, reject) => {
      signals.push(signal);
      active += 1;
      maxActive = Math.max(maxActive, active);
      signal?.addEventListener('abort', () => { active -= 1; reject(new Error('aborted')); });
    })));
    lookupWalkUp.mockImplementation(({ signal }) => fetch('/status', { signal }));
    show({ offlinePollMs: 10, requestTimeoutMs: 50 });
    fill();
    click('Summon Shuttle');
    await screen.findByText(OFFLINE_TEXT);
    await waitFor(() => expect(signals.length).toBeGreaterThan(1));
    click('Close');
    expect(signals.every(signal => signal?.aborted)).toBe(true);
    expect(maxActive).toBe(1);
    fill('Bea');
    click('Summon Shuttle');
    await screen.findByRole('heading', { name: 'This tablet is busy' });
    expect(maxActive).toBe(1);
  });

  test('expired entries leave room for new riders at capacity', async () => {
    const { pruneExpiredBookings, BOOKING_KEY_MAX_AGE_MS } = await import('../components/VerticalTripPlan/WalkUpBookingModal');
    const entries = new Map(Array.from({ length: 100 }, (_, i) => [`rider${i}`, { key: `key${i}`, ts: 1 }]));
    pruneExpiredBookings(entries, BOOKING_KEY_MAX_AGE_MS + 2);
    expect(entries.size).toBe(0);
  });

  test('the same rider can book after the key expires', async () => {
    const { BOOKING_KEY_MAX_AGE_MS } = await import('../components/VerticalTripPlan/WalkUpBookingModal');
    const world = makeWorld();
    await dropAndSummon(world, 'drop');
    const now = Date.now;
    vi.spyOn(Date, 'now').mockImplementation(() => now() + BOOKING_KEY_MAX_AGE_MS + 1);
    click('Close');
    world.restore();
    fill();
    click('Summon Shuttle');
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(requestWalkUp.mock.calls[1][0].idempotencyKey).not.toBe(requestWalkUp.mock.calls[0][0].idempotencyKey);
  }, 15000);
  test('(a) a request that waits through the drop books once and the ride shows once', async () => {
    const world = makeWorld();
    await dropAndSummon(world, 'hang');
    expect(screen.queryByRole('button', { name: /Try again|Summon Shuttle/ })).toBeNull();
    world.restore();
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(world.posts).toBe(1);
    expect(world.booked.size).toBe(1);
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  test('(b) the server booked and the reply was lost: the same key is sent again and the same ride shows once', async () => {
    const world = makeWorld();
    await dropAndSummon(world, 'lose');
    expect(world.booked.size).toBe(1);
    world.restore();
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(world.booked.size).toBe(1);
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(onSuccess).toHaveBeenCalledWith({ hasEmail: false, datetime: 1700000000000 });
    const keys = requestWalkUp.mock.calls.map(call => call[0].idempotencyKey);
    expect(new Set(keys).size).toBe(1);
  });

  test('(c) the server did not book: the rider is told, the key is dropped and a new booking uses a new key', async () => {
    const world = makeWorld();
    await dropAndSummon(world, 'drop');
    world.restore();
    await screen.findByText('Your ride was not booked. Please try again.');
    expect(requestWalkUp).toHaveBeenCalledTimes(1);
    click('Try again anyway');
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    const keys = requestWalkUp.mock.calls.map(call => call[0].idempotencyKey);
    expect(keys).toHaveLength(2);
    expect(keys[1]).not.toBe(keys[0]);
    expect(world.booked.size).toBe(1);
  });

  test('(d) a drop that lasts says to ask for help, with the help phone, and sends nothing more', async () => {
    const world = makeWorld();
    await dropAndSummon(world, 'drop');
    await screen.findByText(STILL_OFFLINE, {}, { timeout: 4000 });
    expect(screen.getByText(/Please ask for help\. Do not book again\./)).toBeTruthy();
    expect(screen.getByText('716-888-4600')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Try again|Summon Shuttle/ })).toBeNull();
    expect(requestWalkUp).toHaveBeenCalledTimes(1);
    expect(world.lookups).toBeGreaterThan(2);
  });

  test('the rider never reads the earlier message to press Call again', async () => {
    const world = makeWorld();
    await dropAndSummon(world, 'drop');
    expect(screen.queryByText(/could not confirm your ride/)).toBeNull();
    expect(screen.queryByText(/try again/i)).toBeNull();
  });

  test('(e) a screen closed during the drop never shows the earlier rider to the next rider', async () => {
    const world = makeWorld();
    await dropAndSummon(world, 'drop');
    click('Close');
    fill('Bea');
    click('Summon Shuttle');
    await screen.findByText('This tablet is checking the last ride. Please wait a moment.');
    expect(screen.queryByText(/Ana|7165550123|555-0123/)).toBeNull();
    await screen.findByRole('heading', { name: 'This tablet is busy' });
    expect(screen.queryByText(/Ana/)).toBeNull();
    expect(requestWalkUp).toHaveBeenCalledTimes(1);
  });

  test('(e2) the held key is resolved in the background when the network returns', async () => {
    const world = makeWorld();
    await dropAndSummon(world, 'drop');
    click('Close');
    const before = world.lookups;
    world.restore();
    await waitFor(() => expect(world.lookups).toBeGreaterThan(before));
    await new Promise(resolve => setTimeout(resolve, 60));
    fill('Bea');
    click('Summon Shuttle');
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    const keys = requestWalkUp.mock.calls.map(call => call[0].idempotencyKey);
    expect(keys).toHaveLength(2);
    expect(keys[1]).not.toBe(keys[0]);
  });

  test('(f) the browser online event runs the lookup without a tap', async () => {
    const world = makeWorld();
    world.up = false;
    world.mode = 'drop';
    show({ offlinePollMs: 600000 });
    fill();
    click('Summon Shuttle');
    await screen.findByText(OFFLINE_TEXT);
    world.up = true;
    const before = world.lookups;
    fireEvent(window, new Event('online'));
    await screen.findByText('Your ride was not booked. Please try again.');
    expect(world.lookups).toBeGreaterThan(before);
  });

  test('a lookup is never sent twice at once and nothing polls after the ride is shown', async () => {
    const world = makeWorld();
    await dropAndSummon(world, 'lose');
    world.restore();
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    const after = world.lookups;
    await new Promise(resolve => setTimeout(resolve, 120));
    expect(world.lookups).toBe(after);
  });
});

describe('words for the dropped network', () => {
  test('(g) every new string exists in English and Spanish and the timing constants are set', async () => {
    const copy = genLocales().walkUp;
    expect(copy.es.offlineText).toBe('Puede que su viaje no esté reservado. Espere aquí. Vamos a revisarlo.');
    for (const key of ['offlineTitle', 'offlineText', 'offlineLongTitle', 'offlineLongText']) {
      expect(typeof copy.en[key]).toBe('string');
      expect(typeof copy.es[key]).toBe('string');
      expect(copy.en[key].length).toBeGreaterThan(5);
      expect(copy.es[key]).not.toBe(copy.en[key]);
      expect(copy.en[key]).not.toMatch(/organization/i);
      expect(copy.es[key]).not.toMatch(/organizaci/i);
    }
    const module = await import('../components/VerticalTripPlan/WalkUpBookingModal');
    expect(module.OFFLINE_POLL_MS).toBe(10000);
    expect(module.OFFLINE_HELP_MS).toBeLessThan(module.WALKUP_IDLE_MS);
    expect(module.OFFLINE_HELP_MS).toBeGreaterThanOrEqual(90000);
  });

  test('the screen reads in Spanish', async () => {
    store.uiStore.ui = { ...store.uiStore.ui, language: 'es' };
    const world = makeWorld();
    world.up = false;
    show();
    fireEvent.click(screen.getByRole('button', { name: /Usar mi nombre y teléfono/ }));
    for (const [label, value] of [['Nombre', 'Ana'], ['Apellido', 'Diaz'], ['Número de teléfono', '7165550123']]) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    }
    fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }));
    fireEvent.click(screen.getByRole('button', { name: 'No, gracias' }));
    fireEvent.click(screen.getByRole('button', { name: 'Llamar al autobús' }));
    await screen.findByText(genLocales().walkUp.es.offlineText);
  });
});
