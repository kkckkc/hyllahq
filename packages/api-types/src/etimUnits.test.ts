import { describe, expect, it } from 'vitest';
import { measurementOfAbbreviation, measurementOfUnece, uneceOfMeasurement } from './etimUnits';

describe('measurementOfAbbreviation', () => {
  it('finds units by their abbreviation', () => {
    expect(measurementOfAbbreviation('mm')).toEqual({ family: 'length', unit: 'mm' });
    expect(measurementOfAbbreviation(' kg ')).toEqual({ family: 'weight', unit: 'kg' });
    expect(measurementOfAbbreviation('°C')).toEqual({ family: 'temperature', unit: 'C' });
    expect(measurementOfAbbreviation('m²')).toEqual({ family: 'area', unit: 'm2' });
  });

  it('gives null for a unit without a family', () => {
    expect(measurementOfAbbreviation('V')).toBeNull();
    expect(measurementOfAbbreviation('')).toBeNull();
  });
});

describe('measurementOfUnece', () => {
  it('finds units by their UN/ECE code', () => {
    expect(measurementOfUnece('MMT')).toEqual({ family: 'length', unit: 'mm' });
    expect(measurementOfUnece('cel')).toEqual({ family: 'temperature', unit: 'C' });
    expect(measurementOfUnece('VLT')).toBeNull();
  });
});

describe('uneceOfMeasurement', () => {
  it('is the reverse of measurementOfUnece', () => {
    expect(uneceOfMeasurement('mm')).toBe('MMT');
    expect(uneceOfMeasurement('C')).toBe('CEL');
    expect(uneceOfMeasurement('ft3')).toBeNull();
  });
});
