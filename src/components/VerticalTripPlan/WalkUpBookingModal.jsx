import { useEffect, useRef, useState } from 'react';
import {
  Box, Button, Flex, Heading, IconButton, Input, Link, Text, VStack, VisuallyHidden
} from '@chakra-ui/react';
import { CloseIcon, WarningIcon } from '@chakra-ui/icons';
import { observer } from 'mobx-react-lite';
import { v4 as uuidv4 } from 'uuid';
import { useStore } from '../../context/RootStore';
import useTranslation from '../../models/useTranslation';
import rides, { GATE_REFUSAL_CODES } from '../../services/transport/rides';
import { DEMO_TIMEOUT_MS } from '../../services/transport/demoRides';
import { getCurrentKioskConfig } from '../../models/kiosk-definitions';
import { TABLET_SCREEN_HEIGHT, isTabletKiosk, kioskHasOwnKeyboard } from '../../models/kiosk-layout';
import { isWalkUpDemoActive } from '../../models/kiosk-walkup';
import { getKioskPickupLine } from '../../services/device/kiosk-setup';
import { checkServiceAvailability } from '../../hooks/useServiceAvailability';
import config from '../../config';
import DemoBanner, { DEMO_BANNER_HEIGHT } from './DemoBanner';
import { BigKeyboardStyles, bigFormProps, getSizes, useVisualViewport, WalkUpLayoutStyles } from './walkUpLayout';

// Two minutes with no touch on any of these screens clears what was typed and
// closes the form, so the next person at a shared device starts fresh.
export const WALKUP_IDLE_MS = 120000;
export const WALKUP_REQUEST_TIMEOUT_MS = 20000;
export const ADOPTED_KEY_REFUSAL_STOPS = true;

const NO_ANSWER = Symbol('walk-up request did not answer');

// How long a booking key can be retried for the same rider and trip.
export const BOOKING_KEY_MAX_AGE_MS = 10 * 60 * 1000;
export const BOOKING_KEY_LIMIT = 100;

// Keys for bookings whose outcomes are not known. They live outside the
// form on purpose: closing or idling the form wipes what was typed, but a rider
// who comes back and books the same trip must still get the same key, or a ride
// that was booked but never confirmed would be booked a second time. It holds a
// one-way digest of the details, never the name or the phone number.
const pendingBookings = new Map();

// A reload wipes the map above. So the tablet can still ask the server about a
// booking whose answer was lost, the key is kept in browser storage, with
// its time and refusal state. A key is random, so it says
// nothing about the rider. Nothing typed and no digest of it is stored.
const STORED_KEYS = 'kioskWalkUpPendingKeys';

const readStored = () => {
  try {
    const list = JSON.parse(window.localStorage.getItem(STORED_KEYS) || '[]');
    return Array.isArray(list)
      ? list.filter(item => item && typeof item.key === 'string' && Number.isFinite(item.ts))
      : [];
  } catch (e) {
    return [];
  }
};

const writeStored = list => {
  try {
    if (list.length) window.localStorage.setItem(STORED_KEYS, JSON.stringify(list));
    else window.localStorage.removeItem(STORED_KEYS);
  } catch (e) {
    // Without storage a reload forgets the key, as before.
  }
};

const persistBooking = booking => {
  writeStored([
    ...readStored().filter(item => item.key !== booking.key),
    { key: booking.key, ts: booking.ts, blocked: Boolean(booking.blocked), ...(booking.adoptedRefusal ? { adoptedRefusal: true } : {}) },
  ]);
};

const forgetKey = key => writeStored(readStored().filter(item => item.key !== key));

// Stored keys still inside the retry window; older ones are dropped.
const readStoredBookings = now => {
  const list = readStored();
  const fresh = list.filter(item => now - item.ts <= BOOKING_KEY_MAX_AGE_MS);
  if (fresh.length !== list.length) writeStored(fresh);
  return fresh;
};

export const clearPendingBooking = () => {
  for (const watcher of offlineWatchers.values()) watcher.stop();
  cancelLookups();
  pendingBookings.clear();
  writeStored([]);
};

export const pruneExpiredBookings = (bookings, now) => {
  for (const [sig, booking] of bookings) {
    if (now - booking.ts > BOOKING_KEY_MAX_AGE_MS) bookings.delete(sig);
  }
};

// Clear only the entry for this key after a confirmed outcome.
const clearSubmittedBooking = key => {
  stopOfflineWatch(key);
  for (const [sig, booking] of pendingBookings) {
    if (booking.key === key) pendingBookings.delete(sig);
  }
  forgetKey(key);
};

// While the store network is down the tablet asks the server again every 10
// seconds and whenever the browser says the network is back. After 100 seconds
// the screen tells the rider to ask for help; the idle timer ends the screen at
// 120 seconds.
export const OFFLINE_POLL_MS = 10000;
export const OFFLINE_HELP_MS = 100000;

let activeLookup = null;
let lookupGeneration = 0;
const cancelLookups = () => {
  lookupGeneration += 1;
  activeLookup?.controller.abort();
};

const lookupOnce = async (key, ms) => {
  const generation = lookupGeneration;
  while (activeLookup) {
    const current = activeLookup;
    const result = await current.promise;
    if (generation !== lookupGeneration) return { answer: null, down: true };
    if (current.key === key) return result;
  }
  const controller = new AbortController();
  const current = { key, controller };
  current.promise = (async () => {
    const timer = setTimeout(() => controller.abort(), ms);
    try {
      const answer = await Promise.race([
        Promise.resolve().then(() => rides.lookupWalkUp({ idempotencyKey: key, signal: controller.signal })),
        new Promise((resolve, reject) => controller.signal.addEventListener('abort', () => reject(NO_ANSWER), { once: true })),
      ]);
      if (answer?.state === 'in_progress') return { answer: null, down: false };
      if (answer?.state === 'booked' || answer?.state === 'not_booked') return { answer, down: false };
      return { answer: null, down: true };
    } catch (e) {
      return { answer: null, down: true };
    } finally {
      clearTimeout(timer);
      if (activeLookup === current) activeLookup = null;
    }
  })();
  activeLookup = current;
  return current.promise;
};

// One watcher per key, kept outside the form so it keeps asking after the
// screen is closed. It stops when the key gets an answer, is finished or freed,
// or is too old to use.
const offlineWatchers = new Map();

const stopOfflineWatch = key => {
  const watcher = offlineWatchers.get(key);
  if (watcher) watcher.stop();
};

const isHeld = booking => [...pendingBookings.values()].some(item => item.key === booking.key);

const watchOffline = (booking, { lookupMs, pollMs, helpMs, listener }) => {
  const existing = offlineWatchers.get(booking.key);
  if (existing) existing.stop();
  const watcher = { listener, busy: false, stopped: false, reachable: false };
  let poll;
  let help;
  const check = async () => {
    if (watcher.stopped || watcher.busy) return;
    if (booking.completed || booking.closed || !isHeld(booking)) {
      watcher.stop();
      return;
    }
    watcher.busy = true;
    const { answer, down } = await lookupOnce(booking.key, lookupMs);
    watcher.busy = false;
    if (watcher.stopped) return;
    if (booking.completed) {
      watcher.stop();
      return;
    }
    if (answer) {
      const callback = watcher.listener;
      watcher.stop();
      if (callback) callback.onAnswer(answer);
      else if (answer.state === 'not_booked') clearSubmittedBooking(booking.key);
    } else if (Date.now() - booking.ts > BOOKING_KEY_MAX_AGE_MS) {
      const callback = watcher.listener;
      watcher.stop();
      callback?.onExpired();
    } else if (!down && !watcher.reachable) {
      // The server answers but has not finished this booking.
      watcher.reachable = true;
      const callback = watcher.listener;
      if (callback) {
        watcher.stop();
        callback.onReachable();
      }
    }
  };
  watcher.stop = () => {
    watcher.stopped = true;
    clearInterval(poll);
    clearTimeout(help);
    window.removeEventListener('online', check);
    watcher.listener = null;
    if (activeLookup?.key === booking.key) activeLookup.controller.abort();
    offlineWatchers.delete(booking.key);
  };
  offlineWatchers.set(booking.key, watcher);
  poll = setInterval(check, pollMs);
  help = setTimeout(() => {
    if (!watcher.stopped && !watcher.reachable) watcher.listener?.onLong();
  }, helpMs);
  window.addEventListener('online', check);
  return () => { if (watcher.listener === listener) watcher.listener = null; cancelLookups(); };
};

// A small one-way digest (cyrb53). It is not for security; it only lets us tell
// whether two bookings are the same without keeping what was typed.
const digest = text => {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
};

const EMPTY = { first: '', last: '', phone: '', email: '' };

// The names the on-screen keyboard stores each field under.
const KEYBOARD_NAMES = {
  first: 'walkUpFirst',
  last: 'walkUpLast',
  phone: 'walkUpPhone',
  email: 'walkUpEmail',
};

export const phoneDigits = value => String(value || '').replace(/\D/g, '').slice(0, 10);

// Shows 716 as 716, 716555 as (716) 555 and a full number as (716) 555-0123.
export const formatPhone = digits => {
  const d = phoneDigits(digits);
  if (d.length <= 3) return d;
  if (d.length <= 6) return `(${d.slice(0, 3)}) ${d.slice(3)}`;
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
};

// The time of a booked ride as the rider reads it, such as 3:15 PM.
export const formatRideTime = (datetime, language = 'en') => {
  if (!Number.isFinite(datetime)) return '';
  // The sentence that shows the time adds its own period, so none is kept on the time.
  return new Date(datetime).toLocaleTimeString(language === 'es' ? 'es-US' : 'en-US', { hour: 'numeric', minute: '2-digit' }).replace(/\.$/, '');
};

export const isEmailShaped = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

// A check-screen row: the part before the first colon is bold.
const Row = ({ text }) => {
  const i = text.indexOf(': ');
  if (i < 0) return <Text>{text}</Text>;
  return (
    <Text>
      <Text as="span" fontWeight="bold">{text.slice(0, i + 1)}</Text>
      {text.slice(i + 1)}
    </Text>
  );
};

const ActionButton = ({ primary, ...props }) => {
  const sz = getSizes();
  return (
    <Button
      variant={primary ? 'brand' : 'outline'}
      type="button"
      minH={sz.buttonH}
      fontSize={sz.button}
      w="100%"
      whiteSpace="normal"
      h="auto"
      py={2}
      {...props}
    />
  );
};

// A labeled text box with a hint and an error that screen readers can reach.
const Field = ({ id, label, hint, error, inputRef, ...inputProps }) => {
  const { t } = useTranslation();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const sz = getSizes();
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ');
  return (
    <Box w="100%" mb={sz.fieldGap}>
      <Text as="label" htmlFor={id} display="block" fontSize={sz.label} fontWeight="bold" mb={sz.big ? 2 : 1}>
        {label}
      </Text>
      <Input
        id={id}
        ref={inputRef}
        size="lg"
        fontSize={sz.input}
        minH={sz.inputH}
        isInvalid={Boolean(error)}
        aria-describedby={describedBy || undefined}
        autoComplete="off"
        {...inputProps}
      />
      {hint && <Text id={hintId} fontSize={sz.hint} color="gray.700" mt={sz.big ? 2 : 1}>{hint}</Text>}
      <Box id={errorId} role="alert" minH={error ? undefined : 0}>
        {error && (
          <Text color="red.600" fontSize={sz.error} fontWeight="bold" mt={sz.big ? 2 : 1}>
            <WarningIcon mr={2} aria-label={t('walkUp.error')} />
            {error}
          </Text>
        )}
      </Box>
    </Box>
  );
};

/**
 * Walk-up booking at a shared kiosk: choose how to book, then type a name and
 * phone number, confirm the ride and summon the shuttle. Nothing typed is kept once
 * the form closes.
 */
const WalkUpBookingModal = observer(({
  isOpen,
  onClose,
  onSuccess,
  onChoosePin,
  // Kept so the caller can pass the same layout numbers it gives the PIN form.
  // eslint-disable-next-line no-unused-vars
  kioskBottomHeight = 255,
  headerHeight = 60,
  requestTimeoutMs,
  offlinePollMs = OFFLINE_POLL_MS,
  offlineHelpMs = OFFLINE_HELP_MS,
}) => {
  useVisualViewport(isOpen);
  const timeoutMs = requestTimeoutMs ?? (isWalkUpDemoActive() ? DEMO_TIMEOUT_MS : WALKUP_REQUEST_TIMEOUT_MS);
  const { ux, ui, activeInput, setKeyboardActiveInput, setKeyboardInputValue, getKeyboardInputValue, onScreenKeyboardInput, setKeyboardType } = useStore().uiStore;
  const { trip } = useStore();
  const { t } = useTranslation();

  const [step, setStep] = useState('choose');
  const [values, setValues] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  // A message shown on the check screen: no answer, still booking, hours.
  const [notice, setNotice] = useState(null);
  const [retryAnyway, setRetryAnyway] = useState(false);
  const [problem, setProblem] = useState('error');
  const [gateText, setGateText] = useState('');

  const headingRef = useRef(null);
  const fieldRefs = { first: useRef(null), last: useRef(null), phone: useRef(null), email: useRef(null) };
  const sessionRef = useRef(0);
  const attemptRef = useRef(0);
  const dialogRef = useRef(null);
  const sendingRef = useRef(null);
  const idleTimerRef = useRef(null);
  const restartIdleRef = useRef(null);
  const detachWatcherRef = useRef(null);

  const usesKeyboardStore = ux === 'kiosk' && !kioskHasOwnKeyboard;

  const clearKeyboardFields = () => {
    Object.values(KEYBOARD_NAMES).forEach(name => {
      setKeyboardActiveInput(name);
      setKeyboardInputValue('');
    });
  };

  const reset = () => {
    detachWatcherRef.current?.();
    detachWatcherRef.current = null;
    cancelLookups();
    sessionRef.current += 1;
    sendingRef.current = null;
    setStep('choose');
    setValues(EMPTY);
    setErrors({});
    setNotice(null);
    setRetryAnyway(false);
    setGateText('');
    setProblem('error');
    clearKeyboardFields();
    setKeyboardActiveInput('transitSearch');
  };

  const closeAll = () => {
    reset();
    setKeyboardType('default');
    onClose();
  };

  // Each time the form opens it starts clean on the first screen.
  useEffect(() => {
    if (isOpen) reset();
    else setKeyboardType('default');
    return () => {
      sessionRef.current += 1;
      detachWatcherRef.current?.();
      detachWatcherRef.current = null;
      cancelLookups();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  // On the large kiosk the on-screen keyboard writes into the store; copy the
  // four fields from there.
  useEffect(() => {
    if (!isOpen || !usesKeyboardStore) return;
    const phoneRaw = getKeyboardInputValue(KEYBOARD_NAMES.phone) || '';
    const phone = phoneDigits(phoneRaw);
    setValues({
      first: getKeyboardInputValue(KEYBOARD_NAMES.first) || '',
      last: getKeyboardInputValue(KEYBOARD_NAMES.last) || '',
      phone,
      email: getKeyboardInputValue(KEYBOARD_NAMES.email) || '',
    });
    // The keyboard can type past 10 digits; trim what it holds too.
    if (phone !== phoneRaw && activeInput === KEYBOARD_NAMES.phone) {
      setKeyboardInputValue(phone);
    }
  }, [onScreenKeyboardInput, isOpen, usesKeyboardStore]);

  // Point the on-screen keyboard at the first field of the screen.
  useEffect(() => {
    if (!isOpen || !usesKeyboardStore) return;
    if (step === 'name') {
      setKeyboardType('default');
      setKeyboardActiveInput(KEYBOARD_NAMES.first);
    } else if (step === 'app') {
      setKeyboardType('default');
      setKeyboardActiveInput(KEYBOARD_NAMES.email);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, isOpen]);

  // The heading gets focus on every screen so a screen reader says where the
  // rider is.
  useEffect(() => {
    if (isOpen && headingRef.current) headingRef.current.focus();
  }, [step, isOpen]);

  // Keep Tab inside the form while it is open.
  useEffect(() => {
    if (!isOpen) return undefined;
    const trap = e => {
      if (e.key !== 'Tab' || !dialogRef.current) return;
      const items = Array.from(
        dialogRef.current.querySelectorAll('button, input, a[href], [tabindex]')
      ).filter(el => !el.disabled && el.tabIndex >= 0);
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const current = document.activeElement;
      if (!dialogRef.current.contains(current)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && (current === first || !items.includes(current))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && current === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', trap);
    return () => document.removeEventListener('keydown', trap);
  }, [isOpen]);

  // Idle timer.
  useEffect(() => {
    if (!isOpen) return undefined;
    const restart = () => {
      clearTimeout(idleTimerRef.current);
      idleTimerRef.current = setTimeout(closeAll, WALKUP_IDLE_MS);
    };
    restart();
    restartIdleRef.current = restart;
    const events = ['pointerdown', 'mousedown', 'touchstart', 'keydown'];
    events.forEach(name => document.addEventListener(name, restart, true));
    return () => {
      clearTimeout(idleTimerRef.current);
      events.forEach(name => document.removeEventListener(name, restart, true));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const setField = (name, value) => {
    setValues(v => ({ ...v, [name]: value }));
    setErrors(e => ({ ...e, [name]: undefined }));
  };

  // Props that tie a text box to either the tablet's own keyboard or the
  // on-screen keyboard.
  const fieldProps = (name, extra = {}) => {
    const kbName = KEYBOARD_NAMES[name];
    const isPhone = name === 'phone';
    return {
      id: `walkup-${name}`,
      inputRef: fieldRefs[name],
      value: isPhone ? formatPhone(values.phone) : values[name],
      inputMode: isPhone ? 'numeric' : name === 'email' ? 'email' : 'text',
      type: isPhone ? 'tel' : name === 'email' ? 'email' : 'text',
      maxLength: isPhone ? 14 : 60,
      onFocus: () => {
        if (usesKeyboardStore) {
          setKeyboardType(isPhone ? 'numeric' : 'default');
          setKeyboardActiveInput(kbName);
        }
      },
      onChange: e => {
        const value = isPhone ? phoneDigits(e.target.value) : e.target.value;
        setField(name, value);
        if (usesKeyboardStore) {
          setKeyboardActiveInput(kbName);
          setKeyboardInputValue(value);
        }
      },
      ...extra,
    };
  };

  const checkName = () => {
    const next = {};
    if (!values.first.trim()) next.first = t('walkUp.firstNameError');
    if (!values.last.trim()) next.last = t('walkUp.lastNameError');
    if (phoneDigits(values.phone).length !== 10) next.phone = t('walkUp.phoneError');
    setErrors(next);
    const firstBad = ['first', 'last', 'phone'].find(k => next[k]);
    if (firstBad) {
      fieldRefs[firstBad].current?.focus();
      return false;
    }
    return true;
  };

  // True when a valid email is typed. Same rule as checkEmail, but an empty
  // box does not count: Next is for sending the link, Skip is for no email.
  const emailReady = values.email.trim() !== '' && isEmailShaped(values.email.trim());

  const checkEmail = () => {
    const email = values.email.trim();
    if (email && !isEmailShaped(email)) {
      setErrors({ email: t('walkUp.emailError') });
      fieldRefs.email.current?.focus();
      return false;
    }
    setErrors({});
    return true;
  };

  const goCheck = () => {
    setNotice(null);
    setStep('check');
  };

  // The steps are plain containers, not forms, because the trip plan around this
  // modal is already inside a form, and a submit here would submit that one and
  // reload the kiosk page. Next and the Enter key call these instead.
  const submitName = () => {
    if (checkName()) setStep('app');
  };
  const submitEmail = () => {
    if (checkEmail()) goCheck();
  };

  const showFailure = e => {
    setRetryAnyway(false);
    setNotice(null);
    if (e?.code === 'KEY_REUSED') {
      setProblem('keyReused');
      setStep('problem');
    } else if (GATE_REFUSAL_CODES.includes(e?.code) && (e.message || e.code === 'KIOSK_NO_LOCATION')) {
      setGateText(e.code === 'KIOSK_NO_LOCATION' ? t('walkUp.noLocation') : e.message);
      setStep('gate');
    } else if (e?.status === 429 || e?.code === 'TRY_LATER') {
      setProblem('wait');
      setStep('problem');
    } else if (e?.status === 400) {
      setProblem('couldNot');
      setStep('problem');
    } else {
      setProblem('error');
      setStep('problem');
    }
  };

  // Asks the server whether a booking key booked a ride. Only a clear "booked"
  // or "not booked" counts; no answer, a slow answer or "still in progress"
  // all come back as null, and the key stays unresolved.
  const askLookup = async key => (await lookupOnce(key, timeoutMs)).answer;

  const finishBooked = (booking, ride) => {
    forgetKey(booking.key);
    booking.acknowledged = true;
    if (booking.inFlight === 0 && !booking.blocked) clearSubmittedBooking(booking.key);
    const hasEmail = Boolean(values.email.trim());
    reset();
    setKeyboardType('default');
    onSuccess({ hasEmail, ...(Number.isFinite(ride?.datetime) ? { datetime: ride.datetime } : {}) });
  };

  const callShuttle = async () => {
    if (sendingRef.current) return;
    const lock = {};
    sendingRef.current = lock;
    const email = values.email.trim();
    const phone = phoneDigits(values.phone);
    const session = sessionRef.current;
    const attempt = ++attemptRef.current;
    const isCurrentAttempt = () => sessionRef.current === session && attemptRef.current === attempt;
    setNotice(null);
    setStep('calling');
    try {
      // The rider may have spent minutes on this form, so the hours are
      // checked again, and only a clear "running" lets the ride through.
      const verdict = await checkServiceAvailability(config.HDS_SERVICE_ID);
      if (!isCurrentAttempt()) return;
      if (verdict !== 'available') {
        setStep('check');
        setNotice(t(verdict === 'unavailable' ? 'routeList.shuttleNotAvailableTimeFrame' : 'tripWizard.shuttleUnconfirmed'));
        return;
      }

      const destination = trip.request.destination;
      const dropoff = {
        title: destination.title,
        address: destination.address,
        coordinates: [destination.point.lng, destination.point.lat],
        ...(typeof destination.stopId === 'string' ? { stopId: destination.stopId } : {}),
      };
      const language = ui?.language || 'en';
      const request = {
        firstName: values.first.trim(),
        lastName: values.last.trim(),
        phone,
        email: email || undefined,
        dropoff,
        passengers: 1,
        language,
      };
      // An unresolved request may belong to this rider even if details changed.
      // Do not send different details until the earlier outcome is resolved.
      const sig = digest(JSON.stringify([
        request.firstName, request.lastName, request.phone, request.dropoff,
        request.passengers,
      ]));
      const now = Date.now();
      for (const booking of pendingBookings.values()) {
        if (now - booking.ts > BOOKING_KEY_MAX_AGE_MS) {
          stopOfflineWatch(booking.key);
          forgetKey(booking.key);
        }
      }
      pruneExpiredBookings(pendingBookings, now);
      let pendingBooking = pendingBookings.get(sig);
      if (!pendingBooking) {
        // An earlier booking that is still unresolved may belong to this rider,
        // so ask the server about it first. "Booked" and "not booked" both free
        // the tablet. A ride found this way is never shown: these details may
        // belong to a different rider. A confirmed booking, or one past the
        // retry window, no longer holds the tablet.
        const inMemory = new Set([...pendingBookings.values()].map(booking => booking.key));
        const holding = [
          ...[...pendingBookings.values()].filter(booking => !booking.completed && now - booking.ts <= BOOKING_KEY_MAX_AGE_MS),
          ...readStoredBookings(now).filter(booking => !inMemory.has(booking.key)),
        ];
        // The tablet shows a neutral message while it asks, never an earlier
        // rider's result.
        if (holding.length) setStep('checking');
        const unresolved = [];
        for (const booking of holding) {
          const answer = await askLookup(booking.key);
          if (!isCurrentAttempt()) return;
          // A saved key may belong to this rider, so it can be sent again.
          // A refused saved key stays held unless it was not booked.
          if (answer?.state === 'not_booked' || (answer && (inMemory.has(booking.key) || booking.blocked) &&
            !(ADOPTED_KEY_REFUSAL_STOPS && booking.adoptedRefusal))) {
            clearSubmittedBooking(booking.key);
          } else unresolved.push(booking);
        }
        if (holding.length) setStep('calling');
        // Different details wait for an unresolved booking held in memory, a
        // reused key, or more than one stored key. The rider's own earlier
        // attempt in this same form says so; anyone else sees a neutral message.
        // Exactly one stored key with no problem is a rider coming back after a
        // reload, so the same key is sent again. The server compares the details:
        // the same details get the same ride, other details get KEY_REUSED.
        const blockers = unresolved.filter(booking => inMemory.has(booking.key) || booking.blocked);
        if (blockers.length || unresolved.length > 1) {
          setProblem(blockers.some(booking => booking.session === session) ? 'keyReused' : 'busy');
          setStep('problem');
          return;
        }
        // Never evict an unresolved booking to make room for another.
        if (pendingBookings.size >= BOOKING_KEY_LIMIT) {
          setProblem('keyReused');
          setStep('problem');
          return;
        }
        pendingBooking = unresolved.length === 1
          ? { key: unresolved[0].key, ts: unresolved[0].ts, language: request.language, emailDigest: digest(email), inFlight: 0, uncertain: true, lost: true, adopted: true, session }
          : { key: uuidv4(), ts: now, language: request.language, emailDigest: digest(email), inFlight: 0, session };
        pendingBookings.set(sig, pendingBooking);
        persistBooking(pendingBooking);
      }
      if (pendingBooking.blocked || pendingBooking.emailDigest !== digest(email)) {
        setProblem('keyReused');
        setStep('problem');
        return;
      }
      if (pendingBooking.completed) {
        finishBooked(pendingBooking, pendingBooking.ride);
        return;
      }
      if (now - pendingBooking.ts > BOOKING_KEY_MAX_AGE_MS) {
        setProblem('keyReused');
        setStep('problem');
        return;
      }
      // Keep the original request language when reusing a key.
      request.language = pendingBooking.language;
      request.idempotencyKey = pendingBooking.key;

      let timedOut = false;
      let timer;
      const wasUncertain = Boolean(pendingBooking.uncertain);
      pendingBooking.uncertain = true;
      pendingBooking.inFlight += 1;
      const requested = rides.requestWalkUp(request);
      // Reconcile the key even if the form was closed or changed. A success
      // waits for acknowledgment and other requests before releasing the entry.
      requested.then(
        ride => { pendingBooking.completed = true; pendingBooking.ride = ride; forgetKey(pendingBooking.key); stopOfflineWatch(pendingBooking.key); },
        e => {
          if (e?.code === 'KEY_REUSED') {
            pendingBooking.blocked = true;
            if (ADOPTED_KEY_REFUSAL_STOPS && pendingBooking.adopted) pendingBooking.adoptedRefusal = true;
            persistBooking(pendingBooking);
          }
          else if (e?.retryable) pendingBooking.lost = true;
          // Another request on this key may have booked if its answer was lost.
          else if (!wasUncertain && !timedOut && !pendingBooking.lost && pendingBooking.inFlight === 1 &&
            (GATE_REFUSAL_CODES.includes(e?.code) || e?.status === 429 || e?.code === 'TRY_LATER' || e?.status === 400)) {
            clearSubmittedBooking(request.idempotencyKey);
          }
        }
      ).then(() => {
        pendingBooking.inFlight -= 1;
        if (pendingBooking.acknowledged && pendingBooking.inFlight === 0 && !pendingBooking.blocked) {
          clearSubmittedBooking(request.idempotencyKey);
        }
      });
      // A reply that comes after we stopped waiting still says what became of
      // the ride.
      requested.then(
        ride => {
          if (!timedOut || !isCurrentAttempt()) return;
          finishBooked(pendingBooking, ride);
        },
        e => {
          // Once the server has closed the key as not booked, a late reply
          // must not change the message.
          if (!timedOut || !isCurrentAttempt() || pendingBooking.closed) return;
          if (e?.retryable) {
            setNotice(t('walkUp.stillBooking'));
            return;
          }
          showFailure(e);
        }
      );
      try {
        const ride = await Promise.race([
          requested,
          new Promise((resolve, reject) => {
            timer = setTimeout(() => reject(NO_ANSWER), timeoutMs);
          }),
        ]);
        if (!isCurrentAttempt()) return;
        finishBooked(pendingBooking, ride);
      } catch (e) {
        if (e === NO_ANSWER) {
          timedOut = true;
          pendingBooking.lost = true;
        }
        if (!isCurrentAttempt()) return;
        // The answer was lost, so ask the server what became of the key. A ride
        // that was booked finishes here. A key the server closed as not booked
        // is dropped, so Try again starts a new booking.
        if (e === NO_ANSWER || e?.retryable) {
          const { answer, down } = await lookupOnce(pendingBooking.key, timeoutMs);
          if (!isCurrentAttempt()) return;
          // A key saved before a reload may belong to another rider, so for it only
          // a success from the booking route counts, never the lookup's "booked".
          if (answer?.state === 'booked' && !pendingBooking.adopted) {
            pendingBooking.completed = true;
            finishBooked(pendingBooking, answer.ride);
            return;
          }
          if (answer?.state === 'not_booked') {
            // Nothing was booked and nothing will be on this key.
            pendingBooking.closed = true;
            clearSubmittedBooking(pendingBooking.key);
            setRetryAnyway(true);
            setNotice(t('walkUp.notBooked'));
            setStep('check');
            return;
          }
          // A lookup failed. The tablet keeps asking and offers help.
          if (!answer && down) {
            pendingBooking.uncertain = true;
            pendingBooking.lost = true;
            setNotice(null);
            setStep('offline');
            restartIdleRef.current?.();
            detachWatcherRef.current = watchOffline(pendingBooking, {
              lookupMs: timeoutMs,
              pollMs: offlinePollMs,
              helpMs: offlineHelpMs,
              listener: {
                onAnswer: reply => {
                  if (!isCurrentAttempt()) {
                    // The screen is gone. A key the server never booked is freed;
                    // a booked one stays held until the same rider sends it again
                    // or the next lookup frees it.
                    if (reply.state === 'not_booked') clearSubmittedBooking(pendingBooking.key);
                    return;
                  }
                  if (reply.state === 'not_booked') {
                    pendingBooking.closed = true;
                    clearSubmittedBooking(pendingBooking.key);
                    setRetryAnyway(true);
                    setNotice(t('walkUp.notBooked'));
                    setStep('check');
                    return;
                  }
                  callShuttle();
                },
                onLong: () => {
                  if (!isCurrentAttempt()) return;
                  setProblem('offlineLong');
                  setStep('problem');
                },
                onReachable: () => {
                  if (!isCurrentAttempt()) return;
                  setRetryAnyway(true);
                  setNotice(t('walkUp.stillBooking'));
                  setStep('check');
                },
                onExpired: () => {
                  if (!isCurrentAttempt()) return;
                  setProblem('keyReused');
                  setStep('problem');
                },
              },
            });
            return;
          }
        }
        // Only a clear not booked answer frees a refused saved key.
        if (e?.code === 'KEY_REUSED' && pendingBooking.adopted) {
          const answer = await askLookup(pendingBooking.key);
          if (!isCurrentAttempt()) return;
          if (answer?.state === 'not_booked' || (!ADOPTED_KEY_REFUSAL_STOPS && answer)) {
            clearSubmittedBooking(pendingBooking.key);
            sendingRef.current = null;
            await callShuttle();
            return;
          }
          setProblem(ADOPTED_KEY_REFUSAL_STOPS ? 'adoptedRefusal' : 'busy');
          setStep('problem');
          return;
        }
        if (e === NO_ANSWER) {
          pendingBooking.uncertain = true;
          setRetryAnyway(true);
          setNotice(t('walkUp.noAnswer'));
          setStep('check');
        } else if (e?.retryable) {
          pendingBooking.uncertain = true;
          setRetryAnyway(true);
          setNotice(t('walkUp.stillBooking'));
          setStep('check');
        } else {
          showFailure(e);
        }
      } finally {
        clearTimeout(timer);
      }
    } finally {
      if (sendingRef.current === lock) sendingRef.current = null;
    }
  };

  if (!isOpen) return null;

  const kioskConfig = getCurrentKioskConfig();
  const helpPhone = config.CALL_CENTER_PHONE;
  const destination = trip?.request?.destination;
  const placeText = [kioskConfig?.displayName, getKioskPickupLine(kioskConfig, ui?.language)].filter(Boolean).join(', ');

  const sz = getSizes();
  const bannerHeight = isWalkUpDemoActive() ? DEMO_BANNER_HEIGHT : 0;
  // While the form is open on a large screen the on-screen keyboard is taller,
  // so its keys are easy to hit, and the form fills the space above it.
  const bigKeyboard = sz.big && usesKeyboardStore;

  const compactProps = isTabletKiosk
    ? {
        position: 'fixed',
        top: 0,
        left: 0,
        transform: 'none',
        h: TABLET_SCREEN_HEIGHT,
        w: '100%',
        paddingX: '24px',
        paddingTop: `${56 + bannerHeight}px`,
        paddingBottom: '16px',
        alignItems: 'flex-start',
        overflowY: 'auto',
        borderRadius: 0,
      }
    : {
        position: 'absolute',
        // Taller than the PIN form so every screen fits without scrolling; it
        // starts just under the header and the demo banner.
        top: `${headerHeight + 10}px`,
        left: '50%',
        transform: 'translateX(-50%)',
        h: '700px',
        w: '700px',
        paddingX: '40px',
        paddingTop: '70px',
        paddingBottom: '30px',
        overflowY: 'auto',
        alignItems: 'flex-start',
        borderRadius: 'md',
      };

  const bigProps = bigFormProps(bannerHeight, bigKeyboard);

  const tabletProps = sz.big ? bigProps : compactProps;

  const titles = {
    choose: t('walkUp.chooseTitle'),
    name: t('walkUp.nameTitle'),
    app: t('walkUp.appTitle'),
    check: t('walkUp.checkTitle'),
    calling: t('walkUp.checkTitle'),
    gate: t('walkUp.cannotComeTitle'),
    problem: t(`walkUp.${{ couldNot: 'couldNotBookTitle', wait: 'waitTitle', error: 'errorTitle', keyReused: 'keyReusedTitle', busy: 'busyTitle', offlineLong: 'offlineLongTitle', adoptedRefusal: 'adoptedRefusalTitle' }[problem]}`),
    checking: t('walkUp.waitTitle'),
    offline: t('walkUp.offlineTitle'),
  };

  const heading = (
    // On the tablet the content is nearly as wide as the screen, so the title keeps clear of the close button and wraps.
    <Heading as="h2" id="walkup-heading" size="lg" fontSize={sz.heading} lineHeight={sz.big ? 1.15 : undefined} pr={sz.big && isTabletKiosk ? '80px' : undefined} ref={headingRef} tabIndex={-1} mb={sz.big ? 6 : 3} sx={{ '&:focus, &:focus-visible': { outline: 'none !important', boxShadow: 'none !important' } }}>
      {titles[step]}
    </Heading>
  );

  const startOver = () => {
    reset();
  };

  const actions = () => {
    switch (step) {
      case 'choose': return  (<VStack spacing={sz.big ? sz.gap + 2 : sz.gap} w="100%">
              <ActionButton primary minH={sz.chooseH} onClick={() => { reset(); onChoosePin(); }} data-test-id="walkup-use-pin">{t('walkUp.havePin')}</ActionButton>
              <ActionButton minH={sz.chooseH} onClick={() => setStep('name')} data-test-id="walkup-use-name">
                <Box>
                  <Text>{t('walkUp.useNamePhone')}</Text>
                  <Text fontSize={sz.big ? sz.hint : 'md'} fontWeight="normal" mt={sz.big ? 2 : 0}>{t('walkUp.noAccountNeeded')}</Text>
                </Box>
              </ActionButton>
              <ActionButton variant="ghost" onClick={closeAll} data-test-id="walkup-back">{t('walkUp.back')}</ActionButton>
            </VStack>);
      case 'name': return  (<VStack spacing={sz.gap} w="100%">
              <ActionButton primary onClick={submitName} data-test-id="walkup-next">{t('walkUp.next')}</ActionButton>
              <ActionButton onClick={() => setStep('choose')} data-test-id="walkup-back">{t('walkUp.back')}</ActionButton>
            </VStack>);
      case 'app': return  (<VStack spacing={sz.gap} w="100%">
              {/* Next only shows once the email is valid. It keeps its space while
                  hidden so Skip never moves, and visibility hidden also removes it
                  from the Tab order and from screen readers. */}
              <ActionButton
                primary
                onClick={submitEmail}
                visibility={emailReady ? 'visible' : 'hidden'}
                data-test-id="walkup-next"
              >{t('walkUp.next')}</ActionButton>
              <VisuallyHidden role="status" aria-live="polite">{emailReady ? t('walkUp.nextReady') : ''}</VisuallyHidden>
              <ActionButton
                onClick={() => { setField('email', ''); if (usesKeyboardStore) { setKeyboardActiveInput(KEYBOARD_NAMES.email); setKeyboardInputValue(''); } setErrors({}); goCheck(); }}
                data-test-id="walkup-skip"
              >{t('walkUp.skip')}</ActionButton>
              <ActionButton onClick={() => { setErrors({}); setStep('name'); }} data-test-id="walkup-back">{t('walkUp.back')}</ActionButton>
            </VStack>);
      case 'check':
      case 'calling': {
        const calling = step === 'calling';
        return  (<VStack spacing={sz.gap} w="100%" sx={sz.big && notice === t('walkUp.notBooked') ? {
              flexDirection: 'row',
              gap: '16px',
              '& > :not(style) ~ :not(style)': { marginTop: 0 },
            } : undefined}>
              <ActionButton primary onClick={callShuttle} isDisabled={calling} isLoading={calling} data-test-id="walkup-call">
                {retryAnyway ? t('tripWizard.summonShuttleRetry') : t('walkUp.callShuttle')}
              </ActionButton>
              <ActionButton onClick={() => { attemptRef.current += 1; setNotice(null); setStep('name'); }} isDisabled={calling} data-test-id="walkup-change">
                {t('walkUp.changeSomething')}
              </ActionButton>
            </VStack>);
      }
      case 'gate': return  (<VStack spacing={sz.gap} w="100%">
              <ActionButton primary onClick={closeAll} data-test-id="walkup-other-ways">{t('walkUp.seeOtherWays')}</ActionButton>
              <ActionButton onClick={startOver} data-test-id="walkup-start-over">{t('walkUp.startOver')}</ActionButton>
            </VStack>);
      case 'problem': return  (<VStack spacing={sz.gap} w="100%">
              {problem !== 'wait' && problem !== 'keyReused' && problem !== 'busy' && problem !== 'offlineLong' && problem !== 'adoptedRefusal' && (
                <ActionButton primary onClick={() => (problem === 'couldNot' ? setStep('name') : goCheck())} data-test-id="walkup-try-again">
                  {t('walkUp.tryAgain')}
                </ActionButton>
              )}
              <ActionButton primary={problem === 'wait'} onClick={startOver} data-test-id="walkup-start-over">{t('walkUp.startOver')}</ActionButton>
            </VStack>);
      default: return null;
    }
  };

  const body = () => {
    switch (step) {
      case 'choose':
        return (
          <>
            {heading}
            <Text fontSize={sz.body} mb={sz.gap}>{t('walkUp.chooseHint')}</Text>

          </>
        );
      case 'name':
        return (
          <Box
            w="100%"
            onKeyDown={e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); submitName(); } }}
          >
            {heading}
            <Text fontSize={sz.body} mb={sz.gap}>{t('walkUp.nameHint')}</Text>
            <Field label={t('walkUp.firstName')} error={errors.first} {...fieldProps('first', { autoComplete: 'off' })} />
            <Field label={t('walkUp.lastName')} error={errors.last} {...fieldProps('last')} />
            <Field label={t('walkUp.phone')} hint={t('walkUp.phoneHint')} error={errors.phone} {...fieldProps('phone')} />

          </Box>
        );
      case 'app':
        return (
          <Box
            w="100%"
            onKeyDown={e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); submitEmail(); } }}
          >
            {heading}
            <Text fontSize={sz.body} mb={sz.gap}>{t('walkUp.appText')}</Text>
            <Field label={t('walkUp.email')} hint={t('walkUp.emailConsent')} error={errors.email} {...fieldProps('email')} />

          </Box>
        );
      case 'check':
      case 'calling': {
        const calling = step === 'calling';
        return (
          <Box w="100%">
            {heading}
            <VStack align="stretch" spacing={sz.rowGap} fontSize={sz.body} mb={sz.gap}>
              <Row text={t('walkUp.rowPickup', { place: placeText })} />
              <Row text={t('walkUp.rowGoingTo', { place: destination?.title || '' })} />
              <Row text={t('walkUp.rowName', { name: `${values.first.trim()} ${values.last.trim()}` })} />
              <Row text={t('walkUp.rowPhone', { phone: formatPhone(values.phone) })} />
            </VStack>
            <Text fontSize={sz.body} mb={sz.gap}>{t('walkUp.checkNote')}</Text>
            <Box role="alert" aria-live="assertive" mb={sz.big ? 4 : 3}>
              {notice && (
                <Text color="red.600" fontSize={sz.error} fontWeight="bold">
                  <WarningIcon mr={2} aria-label={t('walkUp.error')} />
                  {notice}
                </Text>
              )}
            </Box>
            <Box role="status" aria-live="polite" fontSize={sz.body} fontWeight="bold" mb={sz.big ? 4 : 3}>
              {calling ? t('walkUp.calling') : ''}
            </Box>

          </Box>
        );
      }
      case 'checking':
        return (
          <Box w="100%">
            {heading}
            <Text role="status" aria-live="polite" fontSize={sz.body}>{t('walkUp.checkingLast')}</Text>
          </Box>
        );
      case 'offline':
        return (
          <Box w="100%">
            {heading}
            <Text role="status" aria-live="polite" fontSize={sz.body}>{t('walkUp.offlineText')}</Text>
          </Box>
        );
      case 'gate':
        return (
          <Box w="100%">
            {heading}
            <Text role="alert" fontSize={sz.body} mb={sz.gap + 2}>{gateText}</Text>

          </Box>
        );
      case 'problem': {
        const text = { couldNot: 'couldNotBookText', wait: 'waitText', error: 'errorText', keyReused: 'keyReusedText', busy: 'busyText', offlineLong: 'offlineLongText', adoptedRefusal: 'adoptedRefusalText' }[problem];
        return (
          <Box w="100%">
            {heading}
            <Box role="alert" mb={sz.gap + 2}>
              <Text fontSize={sz.body}>{t(`walkUp.${text}`)}</Text>
              {(problem === 'couldNot' || problem === 'keyReused' || problem === 'busy' || problem === 'offlineLong' || problem === 'adoptedRefusal') && helpPhone?.display && (
                <Text fontSize={sz.body} mt={sz.big ? 5 : 3}>
                  {t('walkUp.helpPhone')}{' '}
                  <Link
                    href={`tel:${helpPhone.tel}`}
                    aria-label={t('walkUp.helpPhoneLabel', { phone: helpPhone.display })}
                    color="blue.700"
                    fontWeight="bold"
                    textDecoration="underline"
                    display="inline-block"
                    minH={sz.inputH}
                    lineHeight={sz.inputH}
                    data-test-id="walkup-help-phone"
                  >
                    {helpPhone.display}
                  </Link>
                </Text>
              )}
            </Box>

          </Box>
        );
      }
      default:
        return null;
    }
  };

  return (
    <>
      <WalkUpLayoutStyles />
      <DemoBanner />
      {bigKeyboard && <BigKeyboardStyles />}
      <Flex
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="walkup-heading"
        background="white"
        zIndex={3}
        boxShadow="md"
        {...tabletProps}
        className="walkup-dialog"
        flexDirection="column"
        overflow="hidden"
        alignItems="stretch"
        padding="0"
        height={isTabletKiosk ? 'var(--walkup-viewport-height, var(--walkup-fallback-height, 100vh))' : tabletProps.h}
        top={isTabletKiosk ? 'var(--walkup-viewport-top, 0px)' : tabletProps.top}
      >
        <IconButton
            className="walkup-close"
          onClick={closeAll}
          aria-label={t('global.close')}
          icon={<CloseIcon />}
          pos="absolute"
          top={isWalkUpDemoActive() ? `${DEMO_BANNER_HEIGHT + 16}px` : 4}
          right={4}
          variant="ghost"
          minW={sz.close}
          minH={sz.close}
          fontSize={sz.big ? '28px' : undefined}
          data-test-id="walkup-close"
        />
        <Box className="walkup-scroll" flex="1 1 auto" minH="0" overflowY="auto" w="100%">
          <Box w="100%" maxW={sz.maxW} mx="auto" px={6} pt={sz.big ? 20 : 14}>
            {body()}
          </Box>
        </Box>
        <Box className="walkup-footer" flex="0 0 auto" w="100%" maxW={sz.maxW} mx="auto" px={6} pb={4} pt={2}>
          {actions()}
        </Box>
      </Flex>
    </>
  );
});

export default WalkUpBookingModal;
