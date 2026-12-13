import { describe, expect, it } from 'vitest';
import { unmetPasswordRules } from './passwordPolicy';

describe('unmetPasswordRules', () => {
  it('accepts a long password with a number or symbol', () => {
    expect(unmetPasswordRules('correct horse 7')).toEqual([]);
  });

  it('names each rule that is not met', () => {
    expect(unmetPasswordRules('short')).toEqual(['length', 'character']);
    expect(unmetPasswordRules('my-password-is-long')).toEqual(['guessable']);
  });

  it('refuses names, the local part of the email and the workspace name', () => {
    const personal = ['Sanna Virtanen', 'sv.lingvo@example.com', 'Nordvik Outdoor'];
    for (const password of ['virtanen-2026!', 'xx-LINGVO-xx-1', 'the outdoor life 1']) {
      expect(unmetPasswordRules(password, personal)).toEqual(['guessable']);
    }
    // The domain of the address and very short name parts are not held against it
    expect(unmetPasswordRules('example sv 2026', personal)).toEqual([]);
  });
});
