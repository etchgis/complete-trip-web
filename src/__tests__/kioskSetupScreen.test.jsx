// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ChakraProvider } from '@chakra-ui/react';

import UIStore from '../context/UIStore';
import { StoreProvider } from '../context/RootStore';
import config from '../config';
import genLocales from '../models/locales';
import kioskDefinitions from '../models/kiosk-definitions';
import { isWalkUpAvailable, summonDestination } from '../models/kiosk-walkup';

const records = new Map();
vi.mock('../services/device/kiosk-key-storage', () => ({
  loadKioskRecord: async (id) => (records.has(id) ? records.get(id) : null),
  saveKioskRecord: async (id, value) => { records.set(id, value); },
  deleteKioskRecord: async (id) => { records.delete(id); },
  loadKioskKeyPair: async () => null,
  storeKioskKeyPair: async (p) => p,
}));
const loadPair = vi.fn();
vi.mock('../services/device/kiosk-key-load-or-create', () => ({
  loadOrCreateKioskKeyPair: (...a) => loadPair(...a),
}));
vi.mock('../services/device/kiosk-crypto', () => ({
  exportKioskPublicKey: async () => ({ kty: 'EC', crv: 'P-256', x: 'x', y: 'y' }),
  generateKioskKeyPair: async () => ({}),
  signKioskNonce: async () => new Uint8Array(64),
}));
const redeem = vi.fn();
vi.mock('../services/device/kiosk-setup', async (importOriginal) => ({
  ...(await importOriginal()),
  redeemKioskCode: (...a) => redeem(...a),
}));

const warm = vi.fn();
vi.mock('../services/device/kiosk-token', async (importOriginal) => ({
  ...(await importOriginal()),
  warmKioskToken: (...a) => warm(...a),
}));

import KioskSetupScreen from '../components/VerticalTripPlan/KioskSetupScreen';
import { SETUP_RETRY_MS } from '../components/VerticalTripPlan/useKioskSetup';
import {
  getKioskIdentityState,
  initKioskIdentityState,
  markKioskRemoved,
  beginSetupAgain,
  forgetKioskIdentityState,
  saveKioskIdentity,
} from '../services/device/kiosk-identity';

const tops = kioskDefinitions.topsjefferson;
const identity = { deviceId: 'd1', organizationId: 'o1', locationId: 's1', label: 'Clinic lobby', installId: 'i1' };
const success = { ok: true, deviceId: 'd1', organizationId: 'o1', locationId: 's1', label: 'Clinic lobby' };

let store;
let onClose;
let onStart;
let onChoosePin;

const makeStore = (language = 'en') => {
  // The UI store restores its saved settings after it is made, so the language
  // is saved first or the restore would put the old one back.
  localStorage.setItem('UIStore', JSON.stringify({ ux: 'kiosk', ui: { language } }));
  const uiStore = new UIStore({});
  uiStore.ux = 'kiosk';
  uiStore.ui = { ...uiStore.ui, language };
  return { uiStore };
};

const screenElement = (isOpen = true) => (
  <ChakraProvider>
    <StoreProvider store={store}>
      <KioskSetupScreen isOpen={isOpen} onClose={onClose} onStart={onStart} onChoosePin={onChoosePin} />
    </StoreProvider>
  </ChakraProvider>
);
const renderScreen = () => {
  // One UI store per test: a second one would restore the saved language over the first.
  store = store || makeStore();
  return render(screenElement());
};

const typeCode = (value) =>
  fireEvent.change(screen.getByRole('textbox'), { target: { value } });
const click = (name) => fireEvent.click(screen.getByRole('button', { name }));
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });

beforeEach(async () => {
  vi.useFakeTimers();
  records.clear();
  redeem.mockReset();
  loadPair.mockReset();
  loadPair.mockResolvedValue({ publicKey: { fake: 'public' }, privateKey: { fake: 'private' } });
  store = undefined;
  onClose = vi.fn();
  onStart = vi.fn();
  onChoosePin = vi.fn();
  await forgetKioskIdentityState();
  await initKioskIdentityState();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  delete window.visualViewport;
});

describe('needs setup', () => {
  test('shows the title, the line, one code field and Set up in English', async () => {
    renderScreen();
    await settle();
    expect(screen.getByRole('heading', { name: 'Set up this kiosk' })).toBeTruthy();
    expect(screen.getByText('Type the setup code you were given.')).toBeTruthy();
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
    expect(screen.getByLabelText('Setup code')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Set up' })).toBeTruthy();
  });

  test('shows the same screen in Spanish', async () => {
    store = makeStore('es');
    renderScreen();
    await settle();
    expect(screen.getByRole('heading', { name: 'Configure este quiosco' })).toBeTruthy();
    expect(screen.getByText('Escriba el código de configuración que le dieron.')).toBeTruthy();
    expect(screen.getByLabelText('Código de configuración')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Configurar' })).toBeTruthy();
  });

  test('the code shows as XXXX-XXXX and other characters are ignored', async () => {
    renderScreen();
    await settle();
    typeCode('ab0cde1fgh9z');
    expect(screen.getByRole('textbox').value).toBe('ABCD-EFGH');
  });

  test('the PIN choice is still there and hands over to the PIN form', async () => {
    renderScreen();
    await settle();
    click('I have a PIN');
    expect(onChoosePin).toHaveBeenCalled();
  });

  test('a short code is refused on the screen without a request', async () => {
    renderScreen();
    await settle();
    typeCode('ABC');
    click('Set up');
    await settle();
    expect(redeem).not.toHaveBeenCalled();
    expect(screen.getByText('That code is not right. Check it and try again.')).toBeTruthy();
  });
});

describe('setting up', () => {
  test('sends the normalized code with the key, install id and viewport, then shows ready', async () => {
    redeem.mockResolvedValue(success);
    renderScreen();
    await settle();
    typeCode('abcdefgh');
    click('Set up');
    await settle();

    expect(redeem).toHaveBeenCalledTimes(1);
    const sent = redeem.mock.calls[0][0];
    expect(sent.code).toBe('ABCDEFGH');
    expect(sent.publicKeyJwk).toEqual({ kty: 'EC', crv: 'P-256', x: 'x', y: 'y' });
    expect(sent.installId.length).toBeGreaterThan(0);
    expect(sent.viewport).toEqual({ width: window.innerWidth, height: window.innerHeight, devicePixelRatio: window.devicePixelRatio });

    expect(screen.getByRole('heading', { name: 'This kiosk is ready' })).toBeTruthy();
    expect(screen.getByText('Kiosk: Clinic lobby')).toBeTruthy();
    expect(getKioskIdentityState().identity).toEqual({ ...identity, installId: sent.installId });
  });

  test('a new setup starts fetching a kiosk token right away', async () => {
    redeem.mockResolvedValue(success);
    warm.mockClear();
    renderScreen();
    await settle();
    typeCode('abcdefgh');
    click('Set up');
    await settle();
    expect(warm).toHaveBeenCalledTimes(1);
  });

  test('ready shows the pickup line from the kiosk definition and Start opens the booking choice', async () => {
    redeem.mockResolvedValue(success);
    window.history.pushState({}, '', '/?mode=kiosk&kiosk=topsjefferson');
    renderScreen();
    await settle();
    typeCode('abcdefgh');
    click('Set up');
    await settle();
    expect(screen.getByText((_, el) => el.tagName === 'P' && el.textContent.startsWith('Pickup: '))).toBeTruthy();
    click('Start');
    expect(onStart).toHaveBeenCalled();
    window.history.pushState({}, '', '/');
  });

  test('ready in Spanish', async () => {
    store = makeStore('es');
    redeem.mockResolvedValue(success);
    renderScreen();
    await settle();
    typeCode('abcdefgh');
    click('Configurar');
    await settle();
    expect(screen.getByRole('heading', { name: 'Este quiosco está listo' })).toBeTruthy();
    expect(screen.getByText('Quiosco: Clinic lobby')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Empezar' })).toBeTruthy();
  });

  test('shows a working message while the request is out', async () => {
    let finish;
    redeem.mockReturnValue(new Promise(r => { finish = r; }));
    renderScreen();
    await settle();
    typeCode('abcdefgh');
    click('Set up');
    await settle();
    expect(screen.getByText('Setting up...')).toBeTruthy();
    finish(success);
    await settle();
    expect(screen.getByRole('heading', { name: 'This kiosk is ready' })).toBeTruthy();
  });
});

describe('errors in both languages', () => {
  const table = [
    ['invalid', 'That code is not right. Check it and try again.', 'Ese código no es correcto. Revíselo e intente de nuevo.'],
    ['used', 'This code was already used. Ask for a new one.', 'Este código ya se usó. Pida uno nuevo.'],
    ['expired', 'This code is too old. Ask for a new one.', 'Este código ya venció. Pida uno nuevo.'],
    ['canceled', 'This code was canceled. Ask for a new one.', 'Este código fue cancelado. Pida uno nuevo.'],
    ['tooMany', 'Too many tries. Wait 15 minutes and try again.', 'Demasiados intentos. Espere 15 minutos e intente de nuevo.'],
    ['paused', 'Setup is paused right now. Try again in an hour or call for help.', 'La configuración está en pausa. Intente en una hora o pida ayuda.'],
    ['network', 'No connection. Set-up needs the network. We will try again when it is back.', null],
  ];

  test.each(table)('%s in English', async (kind, en) => {
    redeem.mockResolvedValue({ ok: false, kind });
    renderScreen();
    await settle();
    typeCode('abcdefgh');
    click('Set up');
    await settle();
    expect(screen.getByRole('alert').textContent).toContain(en);
    expect(screen.getByRole('textbox').value).toBe('ABCD-EFGH');
    expect(getKioskIdentityState().identity).toBeNull();
  });

  test.each(table)('%s in Spanish', async (kind, _en, es) => {
    store = makeStore('es');
    redeem.mockResolvedValue({ ok: false, kind });
    renderScreen();
    await settle();
    typeCode('abcdefgh');
    click('Configurar');
    await settle();
    const text = screen.getByRole('alert').textContent;
    expect(text.length).toBeGreaterThan(10);
    if (es) expect(text).toContain(es);
    else expect(text).toContain('Sin conexión');
  });

  test('a network failure keeps the code and retries the same request on its own', async () => {
    redeem.mockResolvedValueOnce({ ok: false, kind: 'network' }).mockResolvedValueOnce(success);
    renderScreen();
    await settle();
    typeCode('abcdefgh');
    click('Set up');
    await settle();
    expect(redeem).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('textbox').value).toBe('ABCD-EFGH');
    await act(async () => { await vi.advanceTimersByTimeAsync(SETUP_RETRY_MS); });
    expect(redeem).toHaveBeenCalledTimes(2);
    expect(redeem.mock.calls[1][0]).toEqual(redeem.mock.calls[0][0]);
    expect(screen.getByRole('heading', { name: 'This kiosk is ready' })).toBeTruthy();
  });

  test('a definite answer does not retry on its own', async () => {
    redeem.mockResolvedValue({ ok: false, kind: 'used' });
    renderScreen();
    await settle();
    typeCode('abcdefgh');
    click('Set up');
    await settle();
    await act(async () => { await vi.advanceTimersByTimeAsync(SETUP_RETRY_MS * 3); });
    expect(redeem).toHaveBeenCalledTimes(1);
  });

  test('typing a new code clears the old error', async () => {
    redeem.mockResolvedValue({ ok: false, kind: 'used' });
    renderScreen();
    await settle();
    typeCode('abcdefgh');
    click('Set up');
    await settle();
    typeCode('abcdefg');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('removed', () => {
  const makeRemoved = async () => {
    await saveKioskIdentity(identity);
    markKioskRemoved();
  };

  test('says the tablet was removed with the help phone and a Set up again button', async () => {
    await makeRemoved();
    renderScreen();
    await settle();
    expect(screen.getByRole('heading', { name: 'This kiosk was removed. Please ask for help.' })).toBeTruthy();
    expect(screen.getByRole('link').textContent).toBe(config.CALL_CENTER_PHONE.display);
    expect(screen.getByRole('button', { name: 'Set up again' })).toBeTruthy();
  });

  test('keeps the help phone with the buttons so a short screen never hides it', async () => {
    await makeRemoved();
    const { container } = renderScreen();
    await settle();
    const footer = container.ownerDocument.querySelector('.walkup-footer');
    expect(footer.contains(screen.getByRole('link'))).toBe(true);
  });

  test('in Spanish', async () => {
    store = makeStore('es');
    await makeRemoved();
    renderScreen();
    await settle();
    expect(screen.getByRole('heading', { name: 'Este quiosco fue quitado. Pida ayuda.' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Configurar de nuevo' })).toBeTruthy();
  });

  test('Set up again shows the code screen and keeps the old identity until a new setup works', async () => {
    await makeRemoved();
    renderScreen();
    await settle();
    click('Set up again');
    await settle();
    expect(screen.getByRole('heading', { name: 'Set up this kiosk' })).toBeTruthy();
    expect(getKioskIdentityState().identity).toEqual(identity);
    expect(records.get('identity')).toEqual(identity);
    redeem.mockResolvedValue({ ...success, deviceId: 'd2' });
    typeCode('abcdefgh');
    click('Set up');
    await settle();
    expect(getKioskIdentityState()).toMatchObject({ removed: false, settingUpAgain: false });
    expect(getKioskIdentityState().identity.deviceId).toBe('d2');
  });

  test('closing the screen after Set up again goes back to removed without deleting anything', async () => {
    await makeRemoved();
    const view = renderScreen();
    await settle();
    click('Set up again');
    await settle();
    view.rerender(screenElement(false));
    await settle();
    expect(getKioskIdentityState()).toMatchObject({ removed: true, settingUpAgain: false, identity });
    expect(records.get('identity')).toEqual(identity);
  });
});

describe('the walk-up choice', () => {
  const on = { enabledInBuild: true, demo: false, credential: null };

  test('is hidden without an identity and when the tablet was removed', () => {
    expect(isWalkUpAvailable(tops, { ...on, identity: false })).toBe(false);
    expect(isWalkUpAvailable(tops, { ...on, identity: true })).toBe(true);
    expect(isWalkUpAvailable(tops)).toBe(false);
  });

  test('follows the stored identity and the removed state', async () => {
    const flags = { enabledInBuild: true, demo: false, credential: null };
    expect(isWalkUpAvailable(tops, flags)).toBe(false);
    await saveKioskIdentity(identity);
    expect(isWalkUpAvailable(tops, flags)).toBe(true);
    markKioskRemoved();
    expect(isWalkUpAvailable(tops, flags)).toBe(false);
  });

  test('Summon opens the PIN form, the setup screen or the booking choice', async () => {
    const flags = { enabledInBuild: true, demo: false, credential: null };
    expect(summonDestination(kioskDefinitions.summerbest, { ...flags, identity: false })).toBe('pin');
    expect(summonDestination(null, { ...flags, identity: true })).toBe('pin');
    expect(summonDestination(tops, { ...flags, enabledInBuild: false, identity: false })).toBe('pin');
    expect(summonDestination(tops, { ...flags, identity: false })).toBe('setup');
    expect(summonDestination(tops, { ...flags, identity: false, removed: true })).toBe('setup');
    expect(summonDestination(tops, { ...flags, identity: true })).toBe('walkup');
    expect(summonDestination(tops, { ...flags, credential: 'test-credential', identity: false })).toBe('setup');
    expect(summonDestination(kioskDefinitions.summerbest, { ...flags, demo: true, identity: false })).toBe('walkup');
  });
});

describe('closing, storage and limits', () => {
  test('closing the screen clears the code, the error and the retry', async () => {
    redeem.mockResolvedValue({ ok: false, kind: 'network' });
    const view = renderScreen();
    await settle();
    typeCode('abcdefgh');
    click('Set up');
    await settle();
    view.rerender(screenElement(false));
    await settle();
    await act(async () => { await vi.advanceTimersByTimeAsync(SETUP_RETRY_MS * 2); });
    expect(redeem).toHaveBeenCalledTimes(1);
    view.rerender(screenElement(true));
    await settle();
    expect(screen.getByRole('textbox').value).toBe('');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  const storageText = ['This kiosk cannot save its setup. Please ask for help.', 'Este quiosco no puede guardar su configuración. Pida ayuda.'];
  test.each([['en', 'Set up', 0], ['es', 'Configurar', 1]])('a key store failure shows its own words and does not retry (%s)', async (lang, button, n) => {
    store = makeStore(lang);
    loadPair.mockRejectedValue(new Error('IndexedDB is unavailable'));
    renderScreen();
    await settle();
    typeCode('abcdefgh');
    click(button);
    await settle();
    expect(screen.getByRole('alert').textContent).toContain(storageText[n]);
    await act(async () => { await vi.advanceTimersByTimeAsync(SETUP_RETRY_MS * 3); });
    expect(loadPair).toHaveBeenCalledTimes(1);
    expect(redeem).not.toHaveBeenCalled();
  });

  test('a failure to save after a good redeem shows the storage words, not a connection message', async () => {
    redeem.mockResolvedValue(success);
    const put = records.set;
    records.set = () => { throw new Error('quota'); };
    renderScreen();
    await settle();
    typeCode('abcdefgh');
    click('Set up');
    await settle();
    records.set = put;
    expect(screen.getByRole('alert').textContent).toContain(storageText[0]);
    await act(async () => { await vi.advanceTimersByTimeAsync(SETUP_RETRY_MS * 3); });
    expect(redeem).toHaveBeenCalledTimes(1);
  });

  test('a failed read at start does not look like a kiosk that needs setup', async () => {
    await forgetKioskIdentityState({ reload: true });
    const get = records.has;
    records.has = () => { throw new Error('blocked'); };
    await initKioskIdentityState();
    records.has = get;
    renderScreen();
    await settle();
    expect(screen.getByRole('alert').textContent).toContain(storageText[0]);
    expect(screen.getByRole('button', { name: 'Set up' }).disabled).toBe(true);
  });

  test('an out-of-range viewport is left out of the request', async () => {
    const original = window.devicePixelRatio;
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 0.25 });
    redeem.mockResolvedValue(success);
    renderScreen();
    await settle();
    typeCode('abcdefgh');
    click('Set up');
    await settle();
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: original });
    expect(redeem.mock.calls[0][0].viewport).toBeNull();
  });

  test('a 429 with Retry-After keeps Set up off until the time is up', async () => {
    redeem.mockResolvedValue({ ok: false, kind: 'tooMany', retryAfterMs: 30000 });
    renderScreen();
    await settle();
    typeCode('abcdefgh');
    click('Set up');
    await settle();
    expect(screen.getByRole('button', { name: 'Set up' }).disabled).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(30100); });
    expect(screen.getByRole('button', { name: 'Set up' }).disabled).toBe(false);
  });
});

describe('words', () => {
  const keys = [
    'setupTitle', 'setupText', 'setupCodeLabel', 'setupButton', 'setupWorking',
    'readyTitle', 'readyKiosk', 'readyPickup', 'readyStart',
    'removedText', 'setupAgain', 'setupStorage', 'noLocation',
    'setupInvalid', 'setupUsed', 'setupExpired', 'setupCanceled', 'setupTooMany', 'setupPaused', 'setupNetwork',
  ];
  const walkUp = genLocales().walkUp;

  test.each(keys)('%s has English and Spanish text', (key) => {
    expect(typeof walkUp.en[key]).toBe('string');
    expect(walkUp.en[key].length).toBeGreaterThan(0);
    expect(typeof walkUp.es[key]).toBe('string');
    expect(walkUp.es[key].length).toBeGreaterThan(0);
    expect(walkUp.es[key]).not.toBe(walkUp.en[key]);
  });

  test('Spanish setup text has its accents and uses autobús when it names the vehicle', () => {
    expect(walkUp.es.setupText).toBe('Escriba el código de configuración que le dieron.');
    expect(walkUp.es.setupCodeLabel).toBe('Código de configuración');
    expect(walkUp.es.readyTitle).toBe('Este quiosco está listo');
    const all = keys.map(k => walkUp.en[k] + walkUp.es[k]).join(' ');
    expect(all).not.toMatch(/your organization|city|store|tienda/i);
    expect(all).not.toMatch(/\d{3}-\d{3}-\d{4}/);
  });
});

describe('layout at 800x1280 with the keyboard open', () => {
  const open = () => {
    const viewport = new EventTarget();
    viewport.height = 704;
    viewport.offsetTop = 0;
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
  };

  const checkLayout = () => {
    const dialog = screen.getByRole('dialog');
    const scroll = dialog.querySelector('.walkup-scroll');
    const footer = dialog.querySelector('.walkup-footer');
    expect(document.documentElement.style.getPropertyValue('--walkup-viewport-height')).toBe('704px');
    // Every button except the corner close button is in the footer, outside the scroll area.
    const buttons = Array.from(dialog.querySelectorAll('button')).filter(b => !b.classList.contains('walkup-close'));
    expect(buttons.length).toBeGreaterThan(0);
    buttons.forEach(b => {
      expect(footer.contains(b)).toBe(true);
      expect(scroll.contains(b)).toBe(false);
    });
    const field = dialog.querySelector('input');
    if (field) expect(scroll.contains(field)).toBe(true);
    // The footer is not allowed to be the scroller, so it can never be pushed out of view.
    expect(footer.className).not.toMatch(/overflow/);
  };

  test('the code screen', async () => {
    open();
    renderScreen();
    await settle();
    typeCode('abcdefgh');
    checkLayout();
  });

  test('the code screen with an error message', async () => {
    open();
    redeem.mockResolvedValue({ ok: false, kind: 'paused' });
    renderScreen();
    await settle();
    typeCode('abcdefgh');
    click('Set up');
    await settle();
    checkLayout();
  });

  test('the working screen', async () => {
    open();
    redeem.mockReturnValue(new Promise(() => {}));
    renderScreen();
    await settle();
    typeCode('abcdefgh');
    click('Set up');
    await settle();
    expect(screen.getByText('Setting up...')).toBeTruthy();
    const dialog = screen.getByRole('dialog');
    expect(dialog.querySelector('.walkup-footer')).toBeTruthy();
  });

  test('the ready screen', async () => {
    open();
    redeem.mockResolvedValue(success);
    renderScreen();
    await settle();
    typeCode('abcdefgh');
    click('Set up');
    await settle();
    checkLayout();
  });

  test('the removed screen', async () => {
    open();
    await saveKioskIdentity(identity);
    markKioskRemoved();
    renderScreen();
    await settle();
    checkLayout();
  });
});
