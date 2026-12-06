import { describe, expect, it } from 'vitest';
import {
  convertMeasurement,
  isUnitInFamily,
  measurementFamilies,
  normalizeMeasurement,
  type MeasurementFamily
} from './measurementUnits';

describe('measurement units', () => {
  it('converts linear units', () => {
    expect(convertMeasurement('length', 1, 'm', 'cm')).toBe(100);
    expect(convertMeasurement('length', 12, 'in', 'ft')).toBe(1);
    expect(convertMeasurement('weight', 1, 'lb', 'g')).toBe(453.59237);
    expect(convertMeasurement('energy', 1, 'kWh', 'kJ')).toBe(3600);
  });

  it('converts temperatures, including offsets', () => {
    expect(convertMeasurement('temperature', 0, 'C', 'F')).toBe(32);
    expect(convertMeasurement('temperature', 100, 'C', 'F')).toBe(212);
    expect(convertMeasurement('temperature', -40, 'C', 'F')).toBe(-40);
    expect(convertMeasurement('temperature', 0, 'C', 'K')).toBe(273.15);
  });

  it('normalises to the base unit', () => {
    expect(normalizeMeasurement('length', 250, 'cm')).toBe(2.5);
    expect(normalizeMeasurement('weight', 500, 'g')).toBe(0.5);
    expect(normalizeMeasurement('temperature', 20, 'C')).toBe(293.15);
  });

  it('round-trips every unit through every other unit in its family', () => {
    for (const [name, family] of Object.entries(measurementFamilies)) {
      const units = Object.keys(family.units);
      for (const from of units) {
        for (const to of units) {
          const there = convertMeasurement(name as MeasurementFamily, 12.5, from, to);
          const back = convertMeasurement(name as MeasurementFamily, there, to, from);
          expect(back).toBeCloseTo(12.5, 6);
        }
      }
    }
  });

  it('has consistent base units', () => {
    for (const family of Object.values(measurementFamilies)) {
      const base = family.units[family.baseUnit as keyof typeof family.units] as {
        factor: number;
        offset?: number;
      };
      expect(base.factor).toBe(1);
      expect(base.offset ?? 0).toBe(0);
    }
  });

  it('rejects units from another family', () => {
    expect(isUnitInFamily('length', 'kg')).toBe(false);
    expect(() => convertMeasurement('length', 1, 'm', 'kg')).toThrow();
    expect(() => normalizeMeasurement('weight', 1, 'toString')).toThrow();
  });
});
