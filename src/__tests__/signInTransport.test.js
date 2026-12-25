import { describe, expect, it } from 'vitest';
import config from '../config.js';
import authentication from '../services/transport/authentication.js';

describe('sign-in transport', () => {
  it('has only configured services in use', () => {
    expect(JSON.stringify(config)).not.toContain('lambda.etch.app/verifications');
  });

  it('has no activation request', () => {
    expect((authentication.default ?? authentication).activate).toBeUndefined();
  });
});
