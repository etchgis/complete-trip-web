// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const getKioskToken = vi.fn();
vi.mock('../services/device/kiosk-token', () => ({ getKioskToken: (...a) => getKioskToken(...a) }));

import { noteKioskActivity, resetKioskUsageForTests, sendKioskSession, SESSION_IDLE_MS, startKioskUsage } from '../services/device/kiosk-usage';

let fetchMock;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  resetKioskUsageForTests();
  getKioskToken.mockReset().mockResolvedValue('kiosk-token-1');
  fetchMock = vi.fn(async () => ({ status: 204 }));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  resetKioskUsageForTests();
  vi.unstubAllGlobals();
});

describe('kiosk usage beacon', () => {
  test('sends one request with only the token', async () => {
    await sendKioskSession();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/device\/kiosk-session$/);
    expect(options.method).toBe('POST');
    expect(options.headers).toEqual({ Authorization: 'Bearer kiosk-token-1' });
    expect(options.body).toBeUndefined();
    expect(Object.keys(options).sort()).toEqual(['headers', 'method', 'signal']);
  });

  test('sends nothing without a kiosk token', async () => {
    getKioskToken.mockResolvedValue(null);
    await sendKioskSession();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('swallows a failed request, a refused request and a failed token', async () => {
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    await expect(sendKioskSession()).resolves.toBeUndefined();
    fetchMock.mockResolvedValueOnce({ status: 401 });
    await expect(sendKioskSession()).resolves.toBeUndefined();
    getKioskToken.mockRejectedValueOnce(new Error('no key'));
    await expect(sendKioskSession()).resolves.toBeUndefined();
  });

  test('counts a visit once however many taps, and again after a quiet time', async () => {
    const t0 = 1000000;
    noteKioskActivity(t0);
    noteKioskActivity(t0 + 1000);
    noteKioskActivity(t0 + 60000);
    noteKioskActivity(t0 + 60000 + SESSION_IDLE_MS);
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    noteKioskActivity(t0 + 60000 + SESSION_IDLE_MS + SESSION_IDLE_MS + 1);
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test('a touch on the page starts one visit, and stopping removes the listener', async () => {
    const stop = startKioskUsage();
    expect(startKioskUsage()).toBe(stop);
    window.dispatchEvent(new Event('pointerdown'));
    window.dispatchEvent(new Event('pointerdown'));
    window.dispatchEvent(new Event('keydown'));
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    stop();
    window.dispatchEvent(new Event('pointerdown'));
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('puts nothing a rider typed into the request', async () => {
    document.body.innerHTML = '<input id="phone" value="5555550100">';
    const stop = startKioskUsage();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '5' }));
    await flush();
    stop();
    expect(JSON.stringify(fetchMock.mock.calls)).not.toContain('5555550100');
    expect(fetchMock.mock.calls[0][1].body).toBeUndefined();
  });
});
