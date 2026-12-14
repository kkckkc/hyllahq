import { describe, expect, it } from 'vitest';
import { DeliveryError, scrubMessage } from './deliveryErrors';

describe('scrubMessage', () => {
  it('removes every secret from the message', () => {
    expect(scrubMessage('login with hunter2 failed, hunter2!', ['hunter2'])).toBe(
      'login with *** failed, ***!'
    );
  });

  it('ignores empty secrets and collapses whitespace', () => {
    expect(scrubMessage('a\n  b', ['', null, undefined])).toBe('a b');
  });

  it('keeps the message short', () => {
    expect(scrubMessage('x'.repeat(1000), []).length).toBe(300);
  });
});

describe('DeliveryError', () => {
  it('is retried unless it is permanent', () => {
    expect(new DeliveryError('no').permanent).toBe(false);
    expect(new DeliveryError('no', true).permanent).toBe(true);
  });
});
