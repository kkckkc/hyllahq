import { afterEach, describe, expect, it } from 'vitest';
import { numeric } from '../attributeTypes/drafts';
import { fromDecimalText, toDecimalText } from './decimalText';
import { applyPreferences } from './i18n';

const prefer = (format_locale: 'en-GB' | 'sv-SE') =>
  applyPreferences({ ui_language: 'en', time_zone: 'UTC', format_locale });

afterEach(() => prefer('en-GB'));

describe('typed decimals', () => {
  it('are shown and read with a comma for a user who writes one', () => {
    prefer('sv-SE');
    expect(toDecimalText('12.5')).toBe('12,5');
    expect(fromDecimalText('12,5')).toBe('12.5');
    expect(numeric('12,5')).toBe(12.5);
  });

  it('leave a comma alone, for the server to refuse, for a user who writes a point', () => {
    prefer('en-GB');
    expect(toDecimalText('12.5')).toBe('12.5');
    expect(numeric('1,000')).toBe('1,000');
  });
});
