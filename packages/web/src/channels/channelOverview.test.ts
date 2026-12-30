import type { Channel } from '@hyllahq/api-types/channelsContract';
import { describe, expect, it } from 'vitest';
import {
  catalogSections,
  currenciesOf,
  describeTargets,
  localesOf,
  shareOf
} from './channelOverview';

const channel = (code: string, catalog_code: string | null) => ({ code, catalog_code }) as Channel;
const catalog = (code: string) => ({
  workspace: 'default',
  code,
  label: code,
  criteria: null,
  country: null,
  size_system: null,
  locale_codes: [],
  currency_codes: []
});

describe('catalogSections', () => {
  it('lists the global section first and keeps catalogs without channels', () => {
    const sections = catalogSections(
      [catalog('retail'), catalog('trade')],
      [channel('web', 'retail'), channel('print', null)]
    );
    expect(
      sections.map(section => [
        section.catalog?.code ?? null,
        section.channels.map(({ code }) => code)
      ])
    ).toEqual([
      [null, ['print']],
      ['retail', ['web']],
      ['trade', []]
    ]);
  });
});

describe('localesOf and currenciesOf', () => {
  it('names each once', () => {
    expect(localesOf([{ locale_codes: ['sv', 'en'] }, { locale_codes: ['en'] }])).toEqual([
      'sv',
      'en'
    ]);
    expect(currenciesOf([{ currency_codes: ['SEK'] }, { currency_codes: ['SEK', 'EUR'] }])).toEqual(
      ['SEK', 'EUR']
    );
  });

  it('is any currency as soon as one channel takes any', () => {
    expect(currenciesOf([{ currency_codes: ['SEK'] }, { currency_codes: [] }])).toBeNull();
  });
});

describe('shareOf', () => {
  it('is nothing of an empty workspace', () => {
    expect(shareOf(0, 0)).toBe(0);
    expect(shareOf(3, 4)).toBe(75);
  });
});

describe('describeTargets', () => {
  const target = (name: string, enabled = true, minutes?: number, paused = false) => ({
    name,
    follows: 'live' as const,
    enabled,
    live:
      minutes === undefined
        ? null
        : {
            recurrence: { type: 'interval' as const, minutes },
            paused,
            pause_reason: null,
            next_run_at: null,
            settings: null
          }
  });

  it('names the first enabled target, how often it is sent and how many more there are', () => {
    expect(describeTargets([])).toBe('No delivery targets');
    expect(describeTargets([target('Feed', true, 240)])).toBe('Feed · Every 4 hours');
    expect(describeTargets([target('Old', false), target('File')])).toBe(
      'File · on demand · 1 more'
    );
    expect(describeTargets([target('Feed', true, 240, true)])).toBe('Feed · paused');
    expect(describeTargets([target('Old', false, 60)])).toBe('Old · paused');
    expect(describeTargets([{ ...target('Shop'), follows: 'releases' }])).toBe(
      'Shop · with each release'
    );
  });
});
