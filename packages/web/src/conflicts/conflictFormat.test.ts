import { describe, expect, it } from 'vitest';
import { conflictScope, resolutionActions, resolvedMessage } from './conflictFormat';

describe('conflictFormat', () => {
  it('offers to use upstream, keep the value set by hand, or dismiss', () => {
    expect(resolutionActions.map(action => action.resolution)).toEqual([
      'accept',
      'reject',
      'dismiss'
    ]);
  });

  it('confirms what a resolution did', () => {
    expect(resolvedMessage('accept', 'import:erp')).toBe('Now using the value from import:erp');
    expect(resolvedMessage('reject', 'import:erp')).toBe('Kept the value set by hand');
    expect(resolvedMessage('dismiss', 'import:erp')).toBe('Conflict dismissed');
  });

  it('names the locale and channel, leaving out what is not scoped', () => {
    expect(conflictScope({ locale: 'en', channel: 'web' })).toBe('en · web');
    expect(conflictScope({ locale: '*', channel: 'web' })).toBe('web');
    expect(conflictScope({ locale: '*', channel: '*' })).toBe('');
  });
});
