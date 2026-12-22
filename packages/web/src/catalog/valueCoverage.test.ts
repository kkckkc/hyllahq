import type { ValueCandidate } from '@hyllahq/api-types/valuesContract';
import { describe, expect, it } from 'vitest';
import { valueCoverage } from './valueCoverage';

const locales = [
  { code: 'en_GB', label: 'English', fallback_code: null },
  { code: 'sv_SE', label: 'Swedish', fallback_code: 'en_GB' },
  { code: 'de_DE', label: 'German', fallback_code: 'en_GB' }
];
const channels = [
  { code: 'web', label: 'Web' },
  { code: 'google', label: 'Google' }
];
const candidate = (locale: string, channel: string, state = 'active') =>
  ({ attribute_id: 'a', locale, catalog: '*', channel, state }) as ValueCandidate;
const attribute = { id: 'a', localizable: true, scopable: true };

describe('valueCoverage', () => {
  it('tells own values from fallbacks and gaps', () => {
    const { rows } = valueCoverage(
      attribute,
      [candidate('en_GB', 'web'), candidate('en_GB', 'google'), candidate('sv_SE', 'web')],
      locales,
      channels
    );
    expect(rows.map(row => [row.code, row.cells])).toEqual([
      ['en_GB', ['missing', 'own', 'own']],
      ['sv_SE', ['missing', 'own', 'fallback']],
      ['de_DE', ['missing', 'fallback', 'fallback']]
    ]);
  });

  it('ignores values that are not active', () => {
    const { rows } = valueCoverage(
      attribute,
      [candidate('en_GB', 'web', 'proposed')],
      locales,
      channels
    );
    expect(rows[0]?.cells).toEqual(['missing', 'missing', 'missing']);
  });

  it('counts a shared value as the fallback of every channel', () => {
    const { rows } = valueCoverage(attribute, [candidate('en_GB', '*')], locales, channels);
    expect(rows[0]?.cells).toEqual(['own', 'fallback', 'fallback']);
  });

  it('has one cell for an attribute that varies by neither', () => {
    const { rows, columns } = valueCoverage(
      { id: 'a', localizable: false, scopable: false },
      [candidate('*', '*')],
      locales,
      channels
    );
    expect(columns).toHaveLength(1);
    expect(rows).toEqual([{ code: '*', label: '', cells: ['own'] }]);
  });
});
