// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import genLocales from '../models/locales';
import { BANNED, IDENTITY, TOPS, mountPage, pointerEvent, resetPage, sameId, settle } from './staffEntryHarness';

afterEach(() => {
  vi.useRealTimers();
  return resetPage(cleanup);
});

const OTHERS = {
  bgmclobby: '/?mode=kiosk&kiosk=bgmclobby',
  summerbest: '/?mode=kiosk&kiosk=summerbest',
  'no id': '/?mode=kiosk',
  'unknown id': '/?mode=kiosk&kiosk=notakiosk',
};

const codeBoxOpen = () => screen.queryByRole('textbox', { name: 'Code' }) !== null;
// The large-screen page hides its app area below the sm width, which is how jsdom sees it, so look past hidden.
const codeBoxPresent = () => screen.queryByRole('textbox', { name: 'Code', hidden: true }) !== null;
const cssRuleHas = (el, pattern) => {
  const css = [...document.querySelectorAll('style')].map((n) => n.textContent).join('\n');
  const classes = String(el.className).split(/\s+/).filter(Boolean);
  return classes.some((c) => new RegExp(`\\.${c}[^{]*\\{[^}]*${pattern}`).test(css));
};
const touchActionOf = (el) => (cssRuleHas(el, 'touch-action:\\s*none') ? 'none' : 'other');
const advance = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const holdTarget = (page) => page.body().querySelector('[data-staff-hold]');
const lift = (target, pointerId) => fireEvent(target, pointerEvent('pointerup', { pointerType: 'touch', clientX: 100, clientY: 20, pointerId }));
const openByHold = async (page, pointerType = 'touch', pointerId) => {
  const target = holdTarget(page);
  fireEvent(target, pointerEvent('pointerdown', { pointerType, clientX: 100, clientY: 20, pointerId }));
  await advance(5000);
  return target;
};

describe('hold the location name', () => {
  test('5 seconds opens the code box', async () => {
    const page = await mountPage({ url: TOPS });
    vi.useFakeTimers();
    fireEvent.pointerDown(holdTarget(page));
    await advance(4999);
    expect(codeBoxOpen()).toBe(false);
    await advance(1);
    expect(codeBoxOpen()).toBe(true);
  });

  test('4 seconds does not', async () => {
    const page = await mountPage({ url: TOPS });
    vi.useFakeTimers();
    fireEvent.pointerDown(holdTarget(page));
    await advance(4000);
    fireEvent.pointerUp(holdTarget(page));
    await advance(5000);
    expect(codeBoxOpen()).toBe(false);
  });

  test.each(['pointerUp', 'pointerLeave', 'pointerCancel'])('%s before 5 seconds cancels it', async (name) => {
    const page = await mountPage({ url: TOPS });
    vi.useFakeTimers();
    fireEvent.pointerDown(holdTarget(page));
    await advance(3000);
    fireEvent[name](holdTarget(page));
    await advance(6000);
    expect(codeBoxOpen()).toBe(false);
  });

  test('nothing is shown during the hold', async () => {
    const page = await mountPage({ url: TOPS });
    const before = sameId(page.body().innerHTML);
    vi.useFakeTimers();
    fireEvent.pointerDown(holdTarget(page));
    await advance(4900);
    expect(sameId(page.body().innerHTML)).toBe(before);
  });

  test.each(Object.entries(OTHERS))('holding the name on %s does nothing', async (_name, url) => {
    const page = await mountPage({ url });
    expect(holdTarget(page)).toBeNull();
    const name = screen.queryByText(/Buffalo General|Summer|Kiosk/);
    vi.useFakeTimers();
    if (name) fireEvent.pointerDown(name);
    await advance(6000);
    expect(codeBoxOpen()).toBe(false);
  });

  test('Tops with the build switch off has no hold target', async () => {
    const page = await mountPage({ url: TOPS, walkup: 'false' });
    expect(holdTarget(page)).toBeNull();
  });

  test.each(['mouse', 'touch'])('a 5 second %s hold opens the code box', async (pointerType) => {
    const page = await mountPage({ url: TOPS });
    vi.useFakeTimers();
    fireEvent(holdTarget(page), pointerEvent('pointerdown', { pointerType, clientX: 100, clientY: 20 }));
    await advance(4999);
    expect(codeBoxOpen()).toBe(false);
    await advance(1);
    expect(codeBoxOpen()).toBe(true);
  });

  test.each(['mouse', 'touch'])('a 10 px %s move during the hold does not cancel it', async (pointerType) => {
    const page = await mountPage({ url: TOPS });
    vi.useFakeTimers();
    const target = holdTarget(page);
    fireEvent(target, pointerEvent('pointerdown', { pointerType, clientX: 100, clientY: 20 }));
    await advance(2000);
    fireEvent(target, pointerEvent('pointermove', { pointerType, clientX: 110, clientY: 20 }));
    await advance(3000);
    expect(codeBoxOpen()).toBe(true);
  });

  test.each(['mouse', 'touch'])('a 30 px %s move during the hold cancels it', async (pointerType) => {
    const page = await mountPage({ url: TOPS });
    vi.useFakeTimers();
    const target = holdTarget(page);
    fireEvent(target, pointerEvent('pointerdown', { pointerType, clientX: 100, clientY: 20 }));
    await advance(2000);
    fireEvent(target, pointerEvent('pointermove', { pointerType, clientX: 130, clientY: 20 }));
    await advance(4000);
    expect(codeBoxOpen()).toBe(false);
  });

  test('a second finger down does not restart the timer', async () => {
    const page = await mountPage({ url: TOPS });
    vi.useFakeTimers();
    const target = holdTarget(page);
    fireEvent(target, pointerEvent('pointerdown', { pointerType: 'touch', clientX: 100, clientY: 20, pointerId: 1 }));
    await advance(3000);
    fireEvent(target, pointerEvent('pointerdown', { pointerType: 'touch', clientX: 100, clientY: 20, pointerId: 2 }));
    await advance(1999);
    expect(codeBoxOpen()).toBe(false);
    await advance(1);
    expect(codeBoxOpen()).toBe(true);
  });

  test('a second finger moving or lifting during the hold does not cancel it', async () => {
    const page = await mountPage({ url: TOPS });
    vi.useFakeTimers();
    const target = holdTarget(page);
    fireEvent(target, pointerEvent('pointerdown', { pointerType: 'touch', clientX: 100, clientY: 20, pointerId: 1 }));
    await advance(2000);
    fireEvent(target, pointerEvent('pointermove', { pointerType: 'touch', clientX: 160, clientY: 20, pointerId: 2 }));
    lift(target, 2);
    await advance(3000);
    expect(codeBoxOpen()).toBe(true);
  });
});

describe('entry=staff in the address', () => {
  test('opens the code box at load on Tops with the switch on', async () => {
    await mountPage({ url: `${TOPS}&entry=staff` });
    expect(codeBoxOpen()).toBe(true);
  });

  test.each(Object.entries(OTHERS))('does nothing on %s', async (_name, url) => {
    const plain = await mountPage({ url });
    const plainHtml = sameId(plain.body().innerHTML);
    cleanup();
    vi.resetModules();
    const withParam = await mountPage({ url: `${url}&entry=staff` });
    expect(codeBoxOpen()).toBe(false);
    expect(sameId(withParam.body().innerHTML)).toBe(plainHtml);
    expect(withParam.calls).toEqual([]);
  });

  test('does nothing on Tops with the switch off', async () => {
    const plain = await mountPage({ url: TOPS, walkup: 'false' });
    const plainHtml = sameId(plain.body().innerHTML);
    cleanup();
    vi.resetModules();
    const withParam = await mountPage({ url: `${TOPS}&entry=staff`, walkup: 'false' });
    expect(codeBoxOpen()).toBe(false);
    expect(sameId(withParam.body().innerHTML)).toBe(plainHtml);
  });

  test('another entry value does nothing', async () => {
    await mountPage({ url: `${TOPS}&entry=other` });
    expect(codeBoxOpen()).toBe(false);
  });
});

describe('entry=staff is taken out of the address', () => {
  test('the box opens, the address loses only entry, and a remount does not open it', async () => {
    await mountPage({ url: `${TOPS}&entry=staff&foo=bar#top` });
    expect(codeBoxOpen()).toBe(true);
    const now = new URL(window.location.href);
    expect(now.searchParams.has('entry')).toBe(false);
    expect(now.searchParams.get('mode')).toBe('kiosk');
    expect(now.searchParams.get('kiosk')).toBe('topsjefferson');
    expect(now.searchParams.get('foo')).toBe('bar');
    expect(now.hash).toBe('#top');
    const current = `${now.pathname}${now.search}${now.hash}`;
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }));
    cleanup();
    vi.resetModules();
    await mountPage({ url: current });
    expect(codeBoxOpen()).toBe(false);
  });

  test.each(Object.entries(OTHERS))('the address is untouched on %s', async (_name, url) => {
    await mountPage({ url: `${url}&entry=staff` });
    expect(window.location.search).toContain('entry=staff');
  });

  test('the address is untouched on Tops with the switch off', async () => {
    await mountPage({ url: `${TOPS}&entry=staff`, walkup: 'false' });
    expect(window.location.search).toContain('entry=staff');
  });

  test('the address is untouched when the box opens by a hold', async () => {
    const page = await mountPage({ url: `${TOPS}&foo=bar` });
    const before = window.location.search;
    vi.useFakeTimers();
    fireEvent.pointerDown(holdTarget(page));
    await advance(5000);
    expect(codeBoxOpen()).toBe(true);
    expect(window.location.search).toBe(before);
  });
});

describe('the large-screen header hold target', () => {
  test('5 seconds opens the code box when the kiosk is walk-up', async () => {
    const page = await mountPage({ url: TOPS, largeScreen: true });
    expect(holdTarget(page)).toBeTruthy();
    vi.useFakeTimers();
    fireEvent.pointerDown(holdTarget(page));
    await advance(4999);
    expect(codeBoxPresent()).toBe(false);
    await advance(1);
    expect(codeBoxPresent()).toBe(true);
    expect(touchActionOf(holdTarget(page))).toBe('none');
  });

  test.each(Object.entries(OTHERS))('does nothing on %s', async (_name, url) => {
    const page = await mountPage({ url, largeScreen: true });
    expect(holdTarget(page)).toBeNull();
    expect(codeBoxPresent()).toBe(false);
  });

  test('does nothing on Tops with the switch off', async () => {
    const page = await mountPage({ url: TOPS, walkup: 'false', largeScreen: true });
    expect(holdTarget(page)).toBeNull();
  });
});

describe('the hold target on a tablet', () => {
  test('uses touch-action none so a pan does not cancel the hold', async () => {
    const page = await mountPage({ url: TOPS });
    expect(touchActionOf(holdTarget(page))).toBe('none');
  });

  test('adds a 14 px hit area around the text without shifting layout', async () => {
    const page = await mountPage({ url: TOPS });
    const target = holdTarget(page);
    expect(cssRuleHas(target, 'padding:\\s*14px')).toBe(true);
    expect(cssRuleHas(target, 'margin-left:\\s*-14px')).toBe(true);
  });
});

describe('early close guard after the box opens', () => {
  test('the close button is ignored until 800 ms after the finger lifts', async () => {
    const page = await mountPage({ url: TOPS });
    vi.useFakeTimers();
    const target = await openByHold(page, 'touch');
    fireEvent(target, pointerEvent('pointerup', { pointerType: 'touch', clientX: 100, clientY: 20 }));
    expect(codeBoxOpen()).toBe(true);

    const closeBtn = within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' });
    fireEvent.click(closeBtn);
    expect(codeBoxOpen()).toBe(true);

    await advance(700);
    fireEvent.click(closeBtn);
    expect(codeBoxOpen()).toBe(true);

    await advance(200);
    fireEvent.click(closeBtn);
    expect(codeBoxOpen()).toBe(false);
  });

  test('a finger held long after the box opened still cannot close it when it lifts', async () => {
    const page = await mountPage({ url: TOPS });
    vi.useFakeTimers();
    const target = await openByHold(page, 'touch');
    await advance(2000);
    expect(codeBoxOpen()).toBe(true);
    const closeBtn = within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' });
    fireEvent.click(closeBtn);
    expect(codeBoxOpen()).toBe(true);
    fireEvent(target, pointerEvent('pointerup', { pointerType: 'touch', clientX: 100, clientY: 20 }));
    fireEvent.click(closeBtn);
    expect(codeBoxOpen()).toBe(true);
    await advance(800);
    fireEvent.click(closeBtn);
    expect(codeBoxOpen()).toBe(false);
  });

  test('an ordinary tap on the close button right after another tap closes the box at once', async () => {
    const page = await mountPage({ url: `${TOPS}&entry=staff` });
    vi.useFakeTimers();
    await advance(2000);
    expect(codeBoxOpen()).toBe(true);
    const closeBtn = within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' });
    fireEvent(closeBtn, pointerEvent('pointerdown', { pointerType: 'touch', clientX: 5, clientY: 5 }));
    fireEvent(closeBtn, pointerEvent('pointerup', { pointerType: 'touch', clientX: 5, clientY: 5 }));
    fireEvent.click(closeBtn);
    expect(codeBoxOpen()).toBe(false);
  });

  test('Escape is ignored until 800 ms after the finger lifts', async () => {
    const page = await mountPage({ url: TOPS });
    vi.useFakeTimers();
    lift(await openByHold(page, 'touch'));
    expect(codeBoxOpen()).toBe(true);

    const input = screen.getByRole('textbox', { name: 'Code' });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(codeBoxOpen()).toBe(true);

    await advance(700);
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(codeBoxOpen()).toBe(true);

    await advance(200);
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(codeBoxOpen()).toBe(false);
  });

  test('Done on Ready is ignored right after the finger lifts and closes later', async () => {
    const redeem = vi.fn().mockResolvedValue({ ok: true, ...IDENTITY });
    const page = await mountPage({ url: TOPS, redeem });
    vi.useFakeTimers();
    lift(await openByHold(page, 'touch'));

    fireEvent.change(screen.getByRole('textbox', { name: 'Code' }), { target: { value: 'ABCD2345' } });
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    await advance(50);
    expect(screen.getByRole('heading', { name: 'Ready' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByRole('heading', { name: 'Ready' })).toBeTruthy();

    await advance(1250);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('heading', { name: 'Ready' })).toBeNull();
    expect(codeBoxOpen()).toBe(false);
  });

  test('a refused code still closes by itself at 3 seconds even when typed right away', async () => {
    const redeem = vi.fn().mockResolvedValue({ ok: false, kind: 'invalid' });
    const page = await mountPage({ url: TOPS, redeem });
    vi.useFakeTimers();
    await openByHold(page, 'touch');

    await advance(100);
    fireEvent.change(screen.getByRole('textbox', { name: 'Code' }), { target: { value: 'ABCD2345' } });
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    await advance(0);
    expect(screen.getByText('That code did not work.')).toBeTruthy();

    await advance(2999);
    expect(codeBoxOpen()).toBe(true);
    await advance(1);
    expect(codeBoxOpen()).toBe(false);
  });

  test('a second finger lifting does not stamp the guard so Close stays blocked until the first lifts', async () => {
    const page = await mountPage({ url: TOPS });
    vi.useFakeTimers();
    const target = await openByHold(page, 'touch', 1);
    const closeBtn = within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' });

    lift(closeBtn, 2);
    await advance(1000);
    fireEvent.click(closeBtn);
    expect(codeBoxOpen()).toBe(true);

    lift(target, 1);
    fireEvent.click(closeBtn);
    expect(codeBoxOpen()).toBe(true);

    await advance(700);
    fireEvent.click(closeBtn);
    expect(codeBoxOpen()).toBe(true);

    await advance(100);
    fireEvent.click(closeBtn);
    expect(codeBoxOpen()).toBe(false);
  });

  test('pointercancel for the holding pointer ends the block after 800 ms', async () => {
    const page = await mountPage({ url: TOPS });
    vi.useFakeTimers();
    const target = await openByHold(page, 'touch', 1);
    await advance(2000);
    const closeBtn = within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' });
    fireEvent.click(closeBtn);
    expect(codeBoxOpen()).toBe(true);

    fireEvent(target, pointerEvent('pointercancel', { pointerType: 'touch', clientX: 100, clientY: 20, pointerId: 1 }));
    fireEvent.click(closeBtn);
    expect(codeBoxOpen()).toBe(true);

    await advance(700);
    fireEvent.click(closeBtn);
    expect(codeBoxOpen()).toBe(true);

    await advance(100);
    fireEvent.click(closeBtn);
    expect(codeBoxOpen()).toBe(false);
  });

  test('pointercancel from another pointer is ignored', async () => {
    const page = await mountPage({ url: TOPS });
    vi.useFakeTimers();
    const target = holdTarget(page);
    fireEvent(target, pointerEvent('pointerdown', { pointerType: 'touch', clientX: 100, clientY: 20, pointerId: 1 }));
    await advance(2000);
    fireEvent(target, pointerEvent('pointercancel', { pointerType: 'touch', clientX: 100, clientY: 20, pointerId: 2 }));
    await advance(3000);
    expect(codeBoxOpen()).toBe(true);

    fireEvent(target, pointerEvent('pointercancel', { pointerType: 'touch', clientX: 100, clientY: 20, pointerId: 2 }));
    await advance(1000);
    const closeBtn = within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' });
    fireEvent.click(closeBtn);
    expect(codeBoxOpen()).toBe(true);

    lift(target, 1);
    await advance(800);
    fireEvent.click(closeBtn);
    expect(codeBoxOpen()).toBe(false);
  });
});

describe('typing a code', () => {
  const REFUSALS = ['invalid', 'used', 'expired', 'canceled', 'tooMany', 'paused', 'network'];
  const typeAndSubmit = async (value) => {
    fireEvent.change(screen.getByRole('textbox', { name: 'Code' }), { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    await advance(0);
  };

  test.each(REFUSALS)('a %s answer shows one plain line and the box closes', async (kind) => {
    const redeem = vi.fn().mockResolvedValue({ ok: false, kind, retryAfterMs: 60000 });
    const page = await mountPage({ url: `${TOPS}&entry=staff`, redeem });
    vi.useFakeTimers();
    await typeAndSubmit('ABCD2345');
    expect(redeem).toHaveBeenCalledTimes(1);
    expect(screen.getByText('That code did not work.')).toBeTruthy();
    BANNED.forEach((word) => expect(page.body().textContent).not.toMatch(word));
    await advance(5000);
    expect(codeBoxOpen()).toBe(false);
    expect(screen.queryByText('That code did not work.')).toBeNull();
    expect(page.records.has('identity')).toBe(false);
  });

  test('a call that throws is a refusal too', async () => {
    const redeem = vi.fn().mockRejectedValue(new Error('boom'));
    await mountPage({ url: `${TOPS}&entry=staff`, redeem });
    vi.useFakeTimers();
    await typeAndSubmit('ABCD2345');
    expect(screen.getByText('That code did not work.')).toBeTruthy();
    await advance(5000);
    expect(codeBoxOpen()).toBe(false);
  });

  test('a code that is too short is a refusal without a call', async () => {
    const redeem = vi.fn();
    await mountPage({ url: `${TOPS}&entry=staff`, redeem });
    vi.useFakeTimers();
    await typeAndSubmit('AB');
    expect(redeem).not.toHaveBeenCalled();
    expect(screen.getByText('That code did not work.')).toBeTruthy();
  });

  test('an accepted code shows Ready, the name and the pickup, and Done closes it', async () => {
    const redeem = vi.fn().mockResolvedValue({ ok: true, ...IDENTITY });
    const page = await mountPage({ url: `${TOPS}&entry=staff`, redeem });
    vi.useFakeTimers();
    await typeAndSubmit('ABCD2345');
    await advance(50);
    expect(screen.getByRole('heading', { name: 'Ready' })).toBeTruthy();
    expect(screen.getByText('Kiosk: Tops lobby')).toBeTruthy();
    expect(screen.getByText('Pickup: Front of the Tops store, under the Tops sign')).toBeTruthy();
    BANNED.forEach((word) => expect(page.body().textContent).not.toMatch(word));
    await advance(1200);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('heading', { name: 'Ready' })).toBeNull();
    expect(codeBoxOpen()).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Summon Shuttle' }));
    await advance(50);
    expect(screen.getByRole('heading', { name: 'Summon the shuttle' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Use my name and phone number/ })).toBeTruthy();
  });

  test('a double tap on OK sends one request', async () => {
    const redeem = vi.fn(() => new Promise(() => {}));
    await mountPage({ url: `${TOPS}&entry=staff`, redeem });
    vi.useFakeTimers();
    fireEvent.change(screen.getByRole('textbox', { name: 'Code' }), { target: { value: 'ABCD2345' } });
    const ok = screen.getByRole('button', { name: 'OK' });
    fireEvent.click(ok);
    fireEvent.click(ok);
    await advance(50);
    expect(redeem).toHaveBeenCalledTimes(1);
  });

  test('closing during the request still saves an accepted code', async () => {
    let answer;
    const redeem = vi.fn(() => new Promise((r) => { answer = r; }));
    const page = await mountPage({ url: `${TOPS}&entry=staff`, redeem });
    vi.useFakeTimers();
    fireEvent.change(screen.getByRole('textbox', { name: 'Code' }), { target: { value: 'ABCD2345' } });
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    await advance(1300);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }));
    expect(codeBoxOpen()).toBe(false);
    answer({ ok: true, ...IDENTITY });
    await advance(50);
    expect(page.records.has('identity')).toBe(true);
    expect(codeBoxOpen()).toBe(false);
  });

  test('a warm-up that throws after the save still shows Ready', async () => {
    let explode = false;
    vi.doMock('../services/device/kiosk-token', async () => {
      const actual = await vi.importActual('../services/device/kiosk-token');
      return { ...actual, warmKioskToken: (...a) => { if (explode) { explode = false; throw new Error('warm'); } return actual.warmKioskToken(...a); } };
    });
    const redeem = vi.fn().mockResolvedValue({ ok: true, ...IDENTITY });
    const page = await mountPage({ url: `${TOPS}&entry=staff`, redeem });
    explode = true;
    fireEvent.change(screen.getByRole('textbox', { name: 'Code' }), { target: { value: 'ABCD2345' } });
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    await settle(80);
    vi.doUnmock('../services/device/kiosk-token');
    expect(screen.getByRole('heading', { name: 'Ready' })).toBeTruthy();
    expect(screen.queryByText('That code did not work.')).toBeNull();
    expect(page.records.has('identity')).toBe(true);
  });

  test('the Ready screen stays for staff to read and closes by itself only after 60 seconds', async () => {
    const redeem = vi.fn().mockResolvedValue({ ok: true, ...IDENTITY });
    await mountPage({ url: `${TOPS}&entry=staff`, redeem });
    vi.useFakeTimers();
    await typeAndSubmit('ABCD2345');
    await advance(50);
    expect(screen.getByRole('heading', { name: 'Ready' })).toBeTruthy();
    await advance(30000);
    expect(screen.getByRole('heading', { name: 'Ready' })).toBeTruthy();
    await advance(29000);
    expect(screen.getByRole('heading', { name: 'Ready' })).toBeTruthy();
    await advance(1100);
    expect(screen.queryByRole('heading', { name: 'Ready' })).toBeNull();
  });

  test('the code screen has an accessible name and Escape closes the box', async () => {
    await mountPage({ url: `${TOPS}&entry=staff` });
    vi.useFakeTimers();
    expect(screen.getByRole('dialog', { name: 'Code' })).toBeTruthy();
    await advance(1300);
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Code' }), { key: 'Escape' });
    expect(codeBoxOpen()).toBe(false);
  });

  test('the close control closes the box', async () => {
    await mountPage({ url: `${TOPS}&entry=staff` });
    vi.useFakeTimers();
    await advance(1300);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }));
    expect(codeBoxOpen()).toBe(false);
  });
});

describe('a removed or unreachable kiosk', () => {
  const choice = () => screen.queryByRole('button', { name: /Use my name and phone number/ });

  test('removed answer: Summon Shuttle opens the PIN form and no other screen', async () => {
    const page = await mountPage({ url: TOPS, stored: IDENTITY, tokenAnswer: 'removed' });
    fireEvent.click(screen.getByRole('button', { name: 'Summon Shuttle' }));
    await settle();
    expect(screen.getByRole('heading', { name: 'Your PIN and phone number' })).toBeTruthy();
    expect(choice()).toBeNull();
    expect(page.body().textContent).not.toMatch(/removed/i);
    BANNED.forEach((word) => expect(page.body().textContent).not.toMatch(word));
  });

  test('network failure alone keeps the name and phone choice and shows nothing new', async () => {
    const page = await mountPage({ url: TOPS, stored: IDENTITY, tokenAnswer: 'network' });
    const before = sameId(page.body().innerHTML);
    fireEvent.click(screen.getByRole('button', { name: 'Summon Shuttle' }));
    await settle();
    expect(choice()).toBeTruthy();
    expect(page.body().textContent).not.toMatch(/removed/i);
    BANNED.forEach((word) => expect(page.body().textContent).not.toMatch(word));
    expect(before).not.toContain('Summon the shuttle');
  });
});

describe('the words in the code box', () => {
  const keys = ['appText', 'codeLabel', 'codeOk', 'codeRefused', 'readyTitle', 'readyKiosk', 'readyPickup', 'readyDone'];
  const copy = genLocales().walkUp;

  test.each(['en', 'es'])('%s has every key and no banned word', (lang) => {
    keys.forEach((key) => {
      expect(typeof copy[lang][key]).toBe('string');
      BANNED.forEach((word) => expect(copy[lang][key]).not.toMatch(word));
      expect(copy[lang][key]).not.toMatch(/PIN/);
    });
  });

  test('the English words are the agreed ones', () => {
    expect(copy.en.codeLabel).toBe('Code');
    expect(copy.en.codeOk).toBe('OK');
    expect(copy.en.codeRefused).toBe('That code did not work.');
    expect(copy.en.readyTitle).toBe('Ready');
    expect(copy.en.readyDone).toBe('Done');
    expect(copy.en.appText).toBe('We can email you a link to get the app. Then you can summon the shuttle from your phone.');
    expect(copy.es.readyDone).toBe('Cerrar');
    expect(copy.es.readyTitle).toBe('Listo');
    expect(copy.es.codeRefused).toBe('Ese código no funcionó.');
  });

  test('the old setup and removed keys are gone', () => {
    const old = ['setupTitle', 'setupText', 'setupCodeLabel', 'setupButton', 'setupWorking', 'setupInvalid', 'setupUsed',
      'setupExpired', 'setupCanceled', 'setupTooMany', 'setupPaused', 'setupNetwork', 'readyStart', 'removedText',
      'setupAgain', 'setupStorage'];
    ['en', 'es'].forEach((lang) => old.forEach((key) => expect(copy[lang][key]).toBeUndefined()));
  });
});
