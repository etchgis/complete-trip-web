/**
 * Switches for booking the shuttle at a kiosk with a name and phone number
 * instead of a PIN.
 *
 * With every switch off the kiosk behaves as it always has: Summon Shuttle
 * opens the PIN form directly.
 */

import { getCurrentKioskConfig } from './kiosk-definitions';
import { hasUsableKioskIdentity } from '../services/device/kiosk-identity';

// Turns the feature on in this build. Off unless the build sets it.
export const walkUpEnabledInBuild = import.meta.env.VITE_KIOSK_WALKUP === 'true';

// For showing the screens only. When the build sets it, the flow is on for every
// kiosk and every answer comes from the browser (see demoRides.js).
export const walkUpDemo = import.meta.env.VITE_KIOSK_WALKUP_DEMO === 'true';

// True only when the demo is built in AND the page is a kiosk page
// (?mode=kiosk). The call center and the web app never see demo behavior, even
// if a demo build is served from the same site.
export const isWalkUpDemoActive = () =>
  walkUpDemo && getCurrentKioskConfig() !== null;

const CREDENTIAL_KEY = 'kioskDeviceCredential';

// A credential kept in browser storage, for test builds only. A production
// build never reads it. Real kiosks use a token from their own key.
export const getKioskDeviceCredential = () => {
  if (import.meta.env.VITE_KIOSK_ALLOW_ORG_OVERRIDE !== 'true') return null;
  try {
    return window.localStorage.getItem(CREDENTIAL_KEY) || null;
  } catch (e) {
    return null;
  }
};

// Whether this kiosk's site offers booking with a name and phone number. Today
// the kiosk definition says so; later the answer can come from the server.
export const kioskOffersNamePhone = (kioskConfig) => Boolean(kioskConfig?.walkUpBooking);

/**
 * Whether Summon Shuttle should offer the name and phone choice: the build and
 * the site turn it on, and the kiosk has an identity that was not removed.
 *
 * @param {object|null} kioskConfig the current kiosk definition
 * @param {object} [flags] overrides for tests
 */
export const isWalkUpAvailable = (
  kioskConfig,
  {
    enabledInBuild = walkUpEnabledInBuild,
    demo = isWalkUpDemoActive(),
    identity = hasUsableKioskIdentity(),
  } = {}
) => {
  if (demo) return true;
  return Boolean(enabledInBuild && kioskOffersNamePhone(kioskConfig) && identity);
};

/**
 * Where Summon Shuttle goes: 'walkup' (the name and phone choice) or 'pin'
 * (the PIN form, as it always was). A tablet with no code, or one that was
 * removed, always gets the PIN form.
 */
export const summonDestination = (kioskConfig, flags) =>
  (isWalkUpAvailable(kioskConfig, flags) ? 'walkup' : 'pin');

/**
 * Whether staff can open the code box on this page: the build turns it on and
 * the kiosk definition offers booking by name and phone. Nothing about the box
 * is mounted anywhere else.
 */
export const staffEntryAvailable = (kioskConfig, { enabledInBuild = walkUpEnabledInBuild } = {}) =>
  Boolean(enabledInBuild && kioskOffersNamePhone(kioskConfig));

/** True when the page address asks for the code box with entry=staff. */
export const staffEntryRequested = (search = window.location.search) =>
  new URLSearchParams(search).get('entry') === 'staff';
