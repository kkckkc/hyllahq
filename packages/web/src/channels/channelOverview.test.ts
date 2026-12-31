import type { Channel } from '@hyllahq/api-types/channelsContract';
import { describe, expect, it } from 'vitest';
import {
  catalogSections,
  currenciesOf,
  describeDeliveries,
  localesOf,
  mainTarget,
  mixesDeliveries,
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

describe('mainTarget', () => {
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
            full_recurrence: null,
            next_full_run_at: null,
            settings: null
          }
  });

  it('names the first enabled target, how often it is sent and how many more there are', () => {
    const text = (...targets: Parameters<typeof mainTarget>[0]) => {
      const found = mainTarget(targets);
      return found && [found.name, found.timing, found.more];
    };
    expect(text()).toBeNull();
    expect(text(target('Feed', true, 240))).toEqual(['Feed', 'Every 4 hours', 0]);
    expect(text(target('Old', false), target('File'))).toEqual(['File', 'on demand', 1]);
    expect(text(target('Feed', true, 240, true))).toEqual(['Feed', 'paused', 0]);
    expect(text(target('Old', false, 60))).toEqual(['Old', 'paused', 0]);
    expect(text({ ...target('Shop'), follows: 'releases' })).toEqual([
      'Shop',
      'with each release',
      0
    ]);
  });
});

describe('what the targets of a channel are sent', () => {
  const of = (...follows: ('live' | 'releases' | null)[]) => follows.map(one => ({ follows: one }));

  it('is mixed only when some get live data and others releases', () => {
    expect(mixesDeliveries(of('live', 'releases'))).toBe(true);
    expect(mixesDeliveries(of('live', 'live'))).toBe(false);
    expect(mixesDeliveries(of('releases', null))).toBe(false);
  });

  it('is told with how many there are', () => {
    expect(describeDeliveries([])).toBe('No delivery targets');
    expect(describeDeliveries(of('live'))).toBe('1 delivery target · live data');
    expect(describeDeliveries(of('live', 'releases'))).toBe(
      '2 delivery targets · live data + releases'
    );
    expect(describeDeliveries(of('live', null))).toBe('2 delivery targets');
  });
});
