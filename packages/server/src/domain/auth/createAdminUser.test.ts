import { describe, expect, it } from 'vitest';
import { checkAdminInput } from './createAdminUser';

describe('checkAdminInput', () => {
  it('returns the trimmed username', () => {
    expect(checkAdminInput({ username: ' admin ', password: 'orange-kettle-42' })).toBe('admin');
  });

  it('refuses a missing username and a weak password, without repeating it', () => {
    expect(() => checkAdminInput({ username: ' ', password: 'orange-kettle-42' })).toThrow(
      'Username is required'
    );
    const weak = () => checkAdminInput({ username: 'admin', password: 'kettle' });
    expect(weak).toThrow('does not meet these rules');
    expect(weak).not.toThrow('kettle');
  });
});
