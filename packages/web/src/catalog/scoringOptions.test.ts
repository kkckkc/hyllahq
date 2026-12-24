import { describe, expect, it } from 'vitest';
import { scoringOptions } from './scoringOptions';

const channels = [
  { code: 'web', label: 'Web', locale_codes: ['en', 'sv'] },
  { code: 'print', label: 'Print', locale_codes: [] }
];

describe('scoringOptions', () => {
  it('has one for each locale of a channel, and one for a channel without any', () => {
    expect(scoringOptions(channels, 'all')).toEqual([
      { value: 'web|en', label: 'Web · en' },
      { value: 'web|sv', label: 'Web · sv' },
      { value: 'print|', label: 'Print' }
    ]);
  });

  it('leaves out locales that cannot be read', () => {
    expect(scoringOptions(channels, ['sv']).map(option => option.value)).toEqual([
      'web|sv',
      'print|'
    ]);
  });
});
