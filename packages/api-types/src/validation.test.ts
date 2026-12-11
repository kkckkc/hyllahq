import { describe, expect, it } from 'vitest';
import {
  isValidGtin,
  isValidPattern,
  validateDate,
  validateItemCount,
  validateLength,
  validateTextFormat,
  visibleLength,
  validateMeasurement,
  validateRange,
  validateTextPattern
} from './validation';

describe('validateTextPattern', () => {
  it('accepts matching values and rejects others', () => {
    expect(validateTextPattern('AB-12', '^[A-Z0-9-]+$')).toBeNull();
    expect(validateTextPattern('ab 12', '^[A-Z0-9-]+$')).toBe('Must match ^[A-Z0-9-]+$');
  });

  it('uses a custom message', () => {
    expect(validateTextPattern('x', '^\\d+$', 'Digits only')).toBe('Digits only');
  });

  it('ignores a missing pattern', () => {
    expect(validateTextPattern('anything', undefined)).toBeNull();
  });
});

describe('isValidPattern', () => {
  it('detects uncompilable patterns', () => {
    expect(isValidPattern('(')).toBe(false);
    expect(isValidPattern('^a+$')).toBe(true);
  });
});

describe('validateRange', () => {
  it('checks both bounds', () => {
    expect(validateRange(5, 1, 10)).toBeNull();
    expect(validateRange(0, 1, 10)).toBe('Must be between 1 and 10');
    expect(validateRange(0, 1)).toBe('Must be at least 1');
    expect(validateRange(11, undefined, 10)).toBe('Must be at most 10');
  });
});

describe('validateMeasurement', () => {
  const rules = {
    family: 'length' as const,
    default_unit: 'cm',
    min: 10,
    max: 200
  };

  it('converts to the default unit before comparing', () => {
    expect(validateMeasurement(rules, 1, 'm')).toBeNull();
    expect(validateMeasurement(rules, 5, 'in')).toBeNull();
    expect(validateMeasurement(rules, 5, 'cm')).toBe('Must be between 10 and 200 cm');
    expect(validateMeasurement(rules, 3, 'm')).toBe('Must be between 10 and 200 cm');
  });

  it('checks decimals on the typed amount', () => {
    expect(validateMeasurement({ ...rules, decimals: 0 }, 12.5, 'cm')).toBe(
      'Expected a whole number'
    );
  });
});

describe('validateTextFormat', () => {
  it('checks GTIN check digits', () => {
    expect(isValidGtin('4006381333931')).toBe(true);
    expect(isValidGtin('4006381333932')).toBe(false);
    expect(isValidGtin('12345')).toBe(false);
    expect(validateTextFormat('73513537', 'gtin')).toBeNull();
    expect(validateTextFormat('73513538', 'gtin')).toMatch(/GTIN/);
  });

  it('checks urls, emails and country codes', () => {
    expect(validateTextFormat('https://example.com/a', 'url')).toBeNull();
    expect(validateTextFormat('ftp://example.com', 'url')).not.toBeNull();
    expect(validateTextFormat('nope', 'url')).not.toBeNull();
    expect(validateTextFormat('a@b.se', 'email')).toBeNull();
    expect(validateTextFormat('a@b', 'email')).not.toBeNull();
    expect(validateTextFormat('SE', 'country_code')).toBeNull();
    expect(validateTextFormat('XX', 'country_code')).not.toBeNull();
    expect(validateTextFormat('anything', undefined)).toBeNull();
  });
});

describe('lengths and counts', () => {
  it('counts only what a reader sees in rich text', () => {
    expect(visibleLength('<p>Hello <b>world</b></p>')).toBe(11);
  });

  it('checks bounds', () => {
    expect(validateLength(1, 2, 4)).toBe('Must be at least 2 characters');
    expect(validateLength(5, 2, 4)).toBe('Must be at most 4 characters');
    expect(validateLength(3, 2, 4)).toBeNull();
    expect(validateItemCount(0, 1, 3)).toBe('Choose at least 1');
    expect(validateItemCount(4, 1, 3)).toBe('Choose at most 3');
  });
});

describe('validateDate', () => {
  it('checks limits and the past', () => {
    expect(validateDate('2026-01-01', { not_in_past: true }, '2026-06-01')).toBe(
      'Must not be in the past'
    );
    expect(validateDate('2026-06-01', { not_in_past: true }, '2026-06-01')).toBeNull();
    expect(validateDate('2026-01-01', { min: '2026-02-01' }, '2026-06-01')).toMatch(/on or after/);
    expect(validateDate('2026-03-01', { max: '2026-02-01' }, '2026-06-01')).toMatch(/on or before/);
  });
});
