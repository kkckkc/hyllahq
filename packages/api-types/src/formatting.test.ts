import { describe, expect, it } from 'vitest';
import { createFormatter } from './formatting';
import { detectPreferences, type Preferences, resolvePreferences } from './preferences';

const formatter = (changes: Partial<Preferences> = {}) =>
  createFormatter({ ui_language: 'en', time_zone: 'UTC', format_locale: 'en-GB', ...changes });

/** Intl separates groups with non-breaking spaces */
const spaced = (text: string) => text.replace(/\s/g, ' ');

describe('createFormatter', () => {
  const moment = '2026-12-10T23:30:00Z';

  it.each([
    ['en-GB', '10 Dec 2026, 23:30', '12,480.5'],
    ['en-US', 'Dec 10, 2026, 11:30 PM', '12,480.5'],
    ['sv-SE', '2026-12-10 23:30', '12 480,5'],
    ['de-DE', '10.12.2026 23:30', '12.480,5']
  ] as const)('writes dates and numbers as %s', (format_locale, date, number) => {
    const format = formatter({ format_locale });
    expect(format.dateTime(moment)).toBe(date);
    expect(spaced(format.number(12480.5))).toBe(number);
  });

  it('uses the time zone for a moment but never shifts a day without a time', () => {
    const format = formatter({ time_zone: 'Europe/Stockholm' });
    expect(format.date(moment)).toBe('11 Dec 2026');
    expect(formatter({ time_zone: 'America/New_York' }).date('2026-12-10')).toBe('10 Dec 2026');
  });

  it('takes month names from the interface language', () => {
    expect(formatter({ ui_language: 'sv' }).date('2026-05-01')).toBe('1 maj 2026');
  });

  it('finds where a day begins and ends, also when the clocks change', () => {
    const format = formatter({ time_zone: 'Europe/Stockholm' });
    expect(format.startOfDay('2026-03-29').toISOString()).toBe('2026-03-28T23:00:00.000Z');
    expect(format.endOfDay('2026-03-29').toISOString()).toBe('2026-03-29T21:59:59.999Z');
    expect(format.startOfDay('2026-10-26').toISOString()).toBe('2026-10-25T23:00:00.000Z');
  });

  it('writes a stored decimal without losing digits', () => {
    expect(spaced(formatter({ format_locale: 'sv-SE' }).decimal('1234567.000000000000001'))).toBe(
      '1 234 567,000000000000001'
    );
  });

  it('writes a share of 100 as a percentage', () => {
    expect(formatter().percent(45)).toBe('45%');
  });
});

describe('preferences', () => {
  it('detects them from a browser', () => {
    expect(detectPreferences(['sv', 'en-US'], 'Europe/Stockholm')).toEqual({
      ui_language: 'sv',
      time_zone: 'Europe/Stockholm',
      format_locale: 'sv-SE'
    });
    expect(detectPreferences(['fr-FR'], 'Nowhere/Nothing')).toEqual({
      ui_language: 'en',
      time_zone: 'UTC',
      format_locale: 'en-GB'
    });
  });

  it('fills in what has not been chosen', () => {
    expect(resolvePreferences({ ui_language: 'sv', time_zone: null })).toEqual({
      ui_language: 'sv',
      time_zone: 'UTC',
      format_locale: 'sv-SE'
    });
  });
});
