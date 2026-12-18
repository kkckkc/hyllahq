import { describe, expect, it } from 'vitest';
import {
  buildDigitalLink,
  digitalLinkPath,
  expandTarget,
  normalizeGtin,
  parseDigitalLinkPath,
  targetTemplateProblem
} from './gs1DigitalLink';

describe('normalizeGtin', () => {
  it('pads GTIN-8, -12 and -13 to 14 digits', () => {
    expect(normalizeGtin('96385074')).toBe('00000096385074');
    expect(normalizeGtin('036000291452')).toBe('00036000291452');
    expect(normalizeGtin('4006381333931')).toBe('04006381333931');
    expect(normalizeGtin('14006381333938')).toBe('14006381333938');
  });

  it('refuses a wrong check digit or length', () => {
    expect(normalizeGtin('4006381333932')).toBeNull();
    expect(normalizeGtin('12345')).toBeNull();
    expect(normalizeGtin('abc')).toBeNull();
  });
});

describe('digitalLinkPath', () => {
  it('adds batch and serial in the order of the standard', () => {
    expect(digitalLinkPath({ gtin: '4006381333931', serial: 'S 1', batch: 'L/1' })).toBe(
      '/01/04006381333931/10/L%2F1/21/S%201'
    );
  });

  it('leaves out empty qualifiers', () => {
    expect(digitalLinkPath({ gtin: '4006381333931', batch: ' ', serial: null })).toBe(
      '/01/04006381333931'
    );
  });

  it('is null for a bad GTIN or a qualifier over 20 characters', () => {
    expect(digitalLinkPath({ gtin: '1' })).toBeNull();
    expect(digitalLinkPath({ gtin: '4006381333931', batch: 'x'.repeat(21) })).toBeNull();
    expect(digitalLinkPath({ gtin: '4006381333931', batch: 'x'.repeat(20) })).not.toBeNull();
  });
});

describe('buildDigitalLink', () => {
  it('joins the base without doubling the slash', () => {
    expect(buildDigitalLink('https://x.example/dl/', { gtin: '4006381333931' })).toBe(
      'https://x.example/dl/01/04006381333931'
    );
  });
});

describe('parseDigitalLinkPath', () => {
  it('reads back what digitalLinkPath wrote', () => {
    const parts = { gtin: '4006381333931', batch: 'L/1', serial: 'S 1' };
    expect(parseDigitalLinkPath(digitalLinkPath(parts)!)).toEqual({
      gtin: '04006381333931',
      batch: 'L/1',
      serial: 'S 1'
    });
  });

  it('refuses unknown or repeated identifiers and a missing GTIN', () => {
    expect(parseDigitalLinkPath('/01/04006381333931/99/x')).toBeNull();
    expect(parseDigitalLinkPath('/01/04006381333931/01/04006381333931')).toBeNull();
    expect(parseDigitalLinkPath('/10/L1')).toBeNull();
    expect(parseDigitalLinkPath('/01/04006381333931/10')).toBeNull();
    expect(parseDigitalLinkPath('/01/04006381333931/10/%E0%A4%A')).toBeNull();
  });
});

describe('target templates', () => {
  it('accepts http(s) URLs with known placeholders only', () => {
    expect(targetTemplateProblem('https://brand.example/p/{gtin}/{batch}')).toBeNull();
    expect(targetTemplateProblem('https://brand.example/{nope}')).toMatch(/Unknown/);
    expect(targetTemplateProblem('javascript:alert(1)')).not.toBeNull();
    expect(targetTemplateProblem('not a url')).not.toBeNull();
  });

  it('expands placeholders URL-encoded, missing ones empty', () => {
    expect(
      expandTarget('https://b.example/{gtin}?l={batch}&s={serial}', { gtin: '1', batch: 'a b' })
    ).toBe('https://b.example/1?l=a%20b&s=');
  });
});
