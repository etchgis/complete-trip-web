import { afterEach, describe, expect, test, vi } from 'vitest';

const load = async () => {
  vi.resetModules();
  return (await import('../config')).default;
};

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('config environment from the build', () => {
  test('no variable gives production', async () => {
    const config = await load();
    expect(config.ENV).toBe('prod');
    expect(config.SERVICES.signin.url).toBe('https://auth.etch.app');
  });

  test('an unknown value gives production', async () => {
    vi.stubEnv('VITE_APP_ENV', 'banana');
    const config = await load();
    expect(config.ENV).toBe('prod');
  });

  test('stage gives the stage services', async () => {
    vi.stubEnv('VITE_APP_ENV', 'stage');
    const config = await load();
    expect(config.ENV).toBe('stage');
    expect(config.SERVICES.auth.url).toBe('https://staging.lambda.etch.app/accounts');
    expect(config.SERVICES.signin.url).toBe('https://auth.etch.app');
  });
});
