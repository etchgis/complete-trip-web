// @vitest-environment jsdom
import { afterEach, describe, expect, test } from 'vitest';

import kioskDefinitions, { getCurrentKioskConfig } from '../models/kiosk-definitions';
import { getKioskPickupLine } from '../services/device/kiosk-setup';
import { isWalkUpAvailable, kioskOffersNamePhone } from '../models/kiosk-walkup';

afterEach(() => window.history.replaceState({}, '', '/'));

const open = (search) => window.history.replaceState({}, '', `/${search}`);

describe('a kiosk address with no kiosk value', () => {
  test('picks no real location and offers no walk-up', () => {
    open('?mode=kiosk');
    const config = getCurrentKioskConfig();
    expect(config.displayName).toBe('');
    expect(config.showShuttle).toBe(false);
    expect(config.pickupDescription).toBe('');
    expect(config.walkUpBooking).toBeUndefined();
    expect(config.device).toBeUndefined();
    expect(kioskOffersNamePhone(config)).toBe(false);
    expect(isWalkUpAvailable(config, { enabledInBuild: true, demo: false, identity: true })).toBe(false);
  });

  test('an id with no definition also shows no name and no Summon Shuttle', () => {
    open('?mode=kiosk&kiosk=bgmc-lobby');
    expect(getCurrentKioskConfig().displayName).toBe('');
    expect(getCurrentKioskConfig().showShuttle).toBe(false);
  });

  test('an empty kiosk value is treated as unknown too', () => {
    open('?mode=kiosk&kiosk=');
    expect(getCurrentKioskConfig().walkUpBooking).toBeUndefined();
    expect(getCurrentKioskConfig().displayName).not.toMatch(/Summer|Buffalo|Tops/);
  });

  test('each named kiosk still loads its own definition', () => {
    ['bgmclobby', 'summerbest', 'topsjefferson'].forEach((id) => {
      open(`?mode=kiosk&kiosk=${id}`);
      expect(getCurrentKioskConfig().displayName).toBe(kioskDefinitions[id].displayName);
    });
  });

  test('outside kiosk mode there is no kiosk config', () => {
    open('');
    expect(getCurrentKioskConfig()).toBeNull();
  });
});

describe('the pickup line by language', () => {
  test.each(['bgmclobby', 'summerbest', 'topsjefferson'])('%s has a Spanish line that differs from English', (id) => {
    const def = kioskDefinitions[id];
    expect(def.pickupDescriptionEs).toBeTruthy();
    expect(getKioskPickupLine(def, 'es')).toBe(def.pickupDescriptionEs);
    expect(getKioskPickupLine(def, 'en')).toBe(def.pickupDescription);
    expect(getKioskPickupLine(def)).toBe(def.pickupDescription);
    expect(def.pickupDescriptionEs).not.toBe(def.pickupDescription);
  });

  test('a pickup description in the address clears the Spanish line', () => {
    open('?mode=kiosk&kiosk=summerbest&pickupDescription=Door%204');
    const config = getCurrentKioskConfig();
    expect(getKioskPickupLine(config, 'es')).toBe('Door 4');
    expect(getKioskPickupLine(config, 'en')).toBe('Door 4');
  });

  test('Spanish falls back to English when the definition has no Spanish line', () => {
    expect(getKioskPickupLine({ pickupDescription: 'Front door' }, 'es')).toBe('Front door');
    expect(getKioskPickupLine({}, 'es')).toBe('');
    expect(getKioskPickupLine(null, 'es')).toBe('');
  });
});
