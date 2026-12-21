import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { loadOrCreateKioskKeyPair } from '../../services/device/kiosk-key-load-or-create';
import { exportKioskPublicKey } from '../../services/device/kiosk-crypto';
import {
  getKioskIdentityState,
  getOrCreateInstallId,
  initKioskIdentityState,
  requestPersistentStorage,
  saveKioskIdentity,
  subscribeKioskIdentity,
} from '../../services/device/kiosk-identity';
import { forgetHeldKioskToken, warmKioskToken } from '../../services/device/kiosk-token';
import { cleanViewport, filterCodeInput, redeemKioskCode } from '../../services/device/kiosk-setup';

// After a refused code the box closes once nobody has typed for this long.
export const REFUSED_IDLE_MS = 60000;

// How long the Ready screen stays up if nobody taps Done.
export const READY_SHOW_MS = 60000;

/** The shared identity state, as a React value. Loads it once on first use. */
const ignoreChanges = () => () => {};

/**
 * With enabled false nothing is read from storage and nothing is subscribed,
 * so pages that never book by name and phone do not touch the browser database.
 */
export const useKioskIdentity = (enabled = true) => {
  useEffect(() => { if (enabled) initKioskIdentityState(); }, [enabled]);
  return useSyncExternalStore(enabled ? subscribeKioskIdentity : ignoreChanges, getKioskIdentityState);
};

/**
 * State for the staff code box. The screen is 'code' (type the code) or 'ready'
 * (the code was accepted). A refusal sets refused and clears the field; the box
 * stays open so staff can type again, and closes once it sits unused. refusedKind
 * is 'connection' or 'tooMany' when the code itself was not judged.
 */
export const useKioskSetup = ({ onClose } = {}) => {
  const identityState = useKioskIdentity();
  const [code, setCodeValue] = useState('');
  const [working, setWorking] = useState(false);
  const [refused, setRefused] = useState(false);
  const [refusedKind, setRefusedKind] = useState('code');
  const [accepted, setAccepted] = useState(null);
  const [hadRefusal, setHadRefusal] = useState(false);
  const alive = useRef(true);
  const busy = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const refuse = (kind) => {
    if (!alive.current) return;
    setWorking(false);
    setRefusedKind(kind === 'network' ? 'connection' : kind === 'tooMany' ? 'tooMany' : 'code');
    setHadRefusal(true);
    setCodeValue('');
    setRefused(true);
  };

  const send = async (value) => {
    let req;
    try {
      const keyPair = await loadOrCreateKioskKeyPair();
      req = {
        code: value,
        publicKeyJwk: await exportKioskPublicKey(keyPair.publicKey),
        installId: await getOrCreateInstallId(),
        viewport: cleanViewport(window.innerWidth, window.innerHeight, window.devicePixelRatio),
      };
    } catch (e) {
      busy.current = false;
      refuse();
      return;
    }
    let result;
    try {
      result = await redeemKioskCode(req);
    } catch (e) {
      result = { ok: false };
    }
    busy.current = false;
    if (!result.ok) {
      refuse(result.kind);
      return;
    }
    let saved;
    try {
      // The server has used up the code, so keep the identity even if the box
      // was closed while the request was in flight.
      saved = await saveKioskIdentity({
        deviceId: result.deviceId,
        organizationId: result.organizationId,
        locationId: result.locationId ?? null,
        label: result.label,
        installId: req.installId,
      });
    } catch (e) {
      refuse();
      return;
    }
    // These only help later requests; a failure must not hide a saved identity.
    try {
      forgetHeldKioskToken();
      warmKioskToken();
      requestPersistentStorage();
    } catch (e) {
      // ignored on purpose
    }
    if (!alive.current) return;
    setWorking(false);
    setCodeValue('');
    setAccepted(saved);
  };

  useEffect(() => {
    if (!accepted) return undefined;
    const timer = setTimeout(() => { if (onCloseRef.current) onCloseRef.current(); }, READY_SHOW_MS);
    return () => clearTimeout(timer);
  }, [accepted]);

  useEffect(() => {
    if (!hadRefusal || working || accepted) return undefined;
    const timer = setTimeout(() => { if (onCloseRef.current) onCloseRef.current(); }, REFUSED_IDLE_MS);
    return () => clearTimeout(timer);
  }, [hadRefusal, working, accepted, code]);

  const setCode = (value) => {
    const kept = filterCodeInput(value);
    setCodeValue(kept);
    if (kept) setRefused(false);
  };

  const submit = () => {
    if (busy.current || accepted) return;
    if (code.length !== 8 || identityState.readFailed) {
      refuse();
      return;
    }
    busy.current = true;
    setWorking(true);
    send(code);
  };

  return {
    screen: accepted ? 'ready' : 'code',
    identity: accepted,
    code,
    setCode,
    submit,
    working,
    refused,
    refusedKind,
  };
};
