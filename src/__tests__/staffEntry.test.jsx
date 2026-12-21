// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { BANNED, IDENTITY, mountPage, resetPage, sameId, settle } from './staffEntryHarness';

// What Summon Shuttle opens at every address, in every tablet state, with the
// build switch on and off. Only Tops with a working code and the switch on
// gets the name and phone choice. Everywhere else it is the PIN form.

afterEach(() => resetPage(cleanup));

const ADDRESSES = {
  tops: '/?mode=kiosk&kiosk=topsjefferson',
  'unknown id': '/?mode=kiosk&kiosk=notakiosk',
  'no kiosk id': '/?mode=kiosk',
};
const STATES = {
  'no code': { stored: null },
  'code accepted': { stored: IDENTITY },
  'code removed': { stored: IDENTITY, tokenAnswer: 'removed' },
};

const cases = [];
Object.entries(ADDRESSES).forEach(([address, url]) =>
  Object.entries(STATES).forEach(([state, opts]) =>
    ['true', 'false'].forEach((walkup) => cases.push({ address, url, state, opts, walkup }))));

const tapSummon = async ({ url, opts, walkup }) => {
  const page = await mountPage({ url, walkup, ...opts });
  fireEvent.click(screen.getByRole('button', { name: 'Summon Shuttle', hidden: true }));
  await settle();
  return { page };
};

describe.each(cases)('$address, $state, build switch $walkup', ({ address, url, state, opts, walkup }) => {
  const isTops = address === 'tops';
  const opensChoice = isTops && state === 'code accepted' && walkup === 'true';

  const noPickup = address === 'unknown id' || address === 'no kiosk id';

  test('Summon Shuttle opens the right screen with no setup words', async () => {
    if (noPickup) {
      const page = await mountPage({ url, walkup, ...opts });
      expect(screen.queryByRole('button', { name: 'Summon Shuttle', hidden: true })).toBeNull();
      BANNED.forEach((word) => expect(page.body().textContent).not.toMatch(word));
      return;
    }
    const { page } = await tapSummon({ url, opts, walkup });
    if (opensChoice) {
      expect(screen.getByRole('heading', { name: 'Summon the shuttle', hidden: true })).toBeTruthy();
      expect(screen.getByRole('button', { name: /Use my name and phone number/, hidden: true })).toBeTruthy();
    } else {
      expect(screen.getByRole('heading', { name: 'Your PIN and phone number', hidden: true })).toBeTruthy();
      expect(screen.queryByRole('button', { name: /Use my name and phone number/, hidden: true })).toBeNull();
    }
    const text = page.body().textContent;
    BANNED.forEach((word) => expect(text).not.toMatch(word));
    if (!opensChoice) expect(text).not.toContain('I have a PIN');
    expect(screen.queryByRole('textbox', { name: 'Code' })).toBeNull();
  });

  test('the hold target and code box exist only for Tops with the switch on', async () => {
    const page = await mountPage({ url, walkup, ...opts });
    const held = page.body().querySelector('[data-staff-hold]');
    expect(Boolean(held)).toBe(isTops && walkup === 'true');
    expect(screen.queryByRole('textbox', { name: 'Code' })).toBeNull();
  });

  if (!isTops) {
    test('the identity database is never opened and the page equals the switch-off page', async () => {
      const show = async (args) => (noPickup ? { page: await mountPage(args) } : tapSummon(args));
      const on = await show({ url, opts, ...opts, walkup: 'true' });
      const onHtml = sameId(on.page.body().innerHTML);
      expect(on.page.open).not.toHaveBeenCalled();
      expect(on.page.calls).toEqual([]);
      cleanup();
      vi.resetModules();
      const off = await show({ url, opts, ...opts, walkup: 'false' });
      expect(off.page.open).not.toHaveBeenCalled();
      expect(sameId(off.page.body().innerHTML)).toBe(onHtml);
    });
  }
});
