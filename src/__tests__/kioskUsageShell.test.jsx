// @vitest-environment jsdom
import { afterEach, describe, expect, test } from 'vitest';
import { act, cleanup } from '@testing-library/react';
import { IDENTITY, mountPage, resetPage, settle } from './staffEntryHarness';

// The visit count starts from the app shell, so it does not need the trip plan
// screen, and a reload right after a booking does not start a second visit.

afterEach(async () => {
  window.sessionStorage.clear();
  await resetPage(cleanup);
});

const TOPS = '/?mode=kiosk&kiosk=topsjefferson';
const sessionCalls = () => globalThis.fetch.mock.calls.filter(([url]) => String(url).endsWith('/device/kiosk-session'));
const touch = async () => {
  await act(async () => { window.dispatchEvent(new Event('pointerdown')); });
  await settle(50);
};

describe('visit count from the app shell', () => {
  test('counts one visit with no trip plan screen on the page', async () => {
    await mountPage({ url: TOPS, stored: IDENTITY, withTripPlan: false });
    await touch();
    await touch();
    expect(sessionCalls()).toHaveLength(1);
    expect(sessionCalls()[0][1].headers).toEqual({ Authorization: 'Bearer t' });
  });

  test('counts nothing on a kiosk with no sign-in identity', async () => {
    await mountPage({ url: TOPS, stored: null, withTripPlan: false });
    await touch();
    expect(sessionCalls()).toHaveLength(0);
  });

  test('counts nothing when the build switch is off', async () => {
    await mountPage({ url: TOPS, stored: IDENTITY, walkup: 'false', withTripPlan: false });
    await touch();
    expect(sessionCalls()).toHaveLength(0);
  });

  test('a reload soon after a touch does not start a second visit', async () => {
    await mountPage({ url: TOPS, stored: IDENTITY, withTripPlan: false });
    await touch();
    expect(sessionCalls()).toHaveLength(1);
    // A reload keeps session storage and drops everything in memory.
    cleanup();
    const { forgetKioskUsageMemoryForTests } = await import('../services/device/kiosk-usage');
    forgetKioskUsageMemoryForTests();
    const before = globalThis.fetch.mock.calls.length;
    const fetchBefore = globalThis.fetch;
    await mountPage({ url: TOPS, stored: IDENTITY, withTripPlan: false });
    expect(globalThis.fetch).not.toBe(fetchBefore);
    await touch();
    expect(before).toBeGreaterThan(0);
    expect(sessionCalls()).toHaveLength(0);
  });
});
