import { describe, expect, it } from 'vitest';
import { AttributeValueError, CellError } from './definition';
import { carbonFootprintType } from './fixtureType';
import {
  findAttributeType,
  listAttributeTypes,
  registerAttributeType,
  requireAttributeType
} from './registry';
import { attributeTypes } from '../attributesContract';

describe('the attribute type registry', () => {
  it('holds every core type under its own code', () => {
    for (const code of attributeTypes) expect(findAttributeType(code)?.code).toBe(code);
  });

  it('prefixes the type of a plugin with the code of the plugin', () => {
    expect(registerAttributeType('dpp', carbonFootprintType)).toBe('dpp.carbon_footprint');
    // Registering the same definition again is harmless
    expect(registerAttributeType('dpp', carbonFootprintType)).toBe('dpp.carbon_footprint');
    expect(requireAttributeType('dpp.carbon_footprint').label).toBe('Carbon footprint');
    expect(listAttributeTypes().filter(type => type.code.includes('.'))).toHaveLength(1);
    expect(findAttributeType('carbon_footprint')).toBeUndefined();
  });

  it('refuses a second definition of a code and codes that could collide', () => {
    registerAttributeType('dpp', carbonFootprintType);
    expect(() => registerAttributeType('dpp', { ...carbonFootprintType })).toThrow(
      'already registered'
    );
    expect(() => registerAttributeType('Dpp', carbonFootprintType)).toThrow('Invalid plugin');
    expect(() => registerAttributeType('dpp', { ...carbonFootprintType, code: 'a.b' })).toThrow(
      'Invalid attribute type'
    );
  });

  it('refuses to write a type that is not installed', () => {
    expect(() => requireAttributeType('gone.type')).toThrow(AttributeValueError);
  });

  it('validates, normalises and serialises with the definition of the plugin', () => {
    registerAttributeType('dpp', carbonFootprintType);
    const type = requireAttributeType('dpp.carbon_footprint');
    const broken: string[] = [];
    const rule = (message: string | null) => {
      if (message !== null) broken.push(message);
    };

    const valid = type.validate({ kg: 12, method: ' iso ', extra: 1 }, { max_kg: 10 }, { rule });
    expect(broken).toEqual(['Must be at most 10 kg']);
    const value = type.normalise(valid, {});
    expect(value).toEqual({ kg: 12, method: 'ISO' });
    expect(type.number?.(value, {})).toBe(12);
    expect(type.toCell(value, {})).toBe('12 ISO');
    expect(type.fromCell('12 ISO', {})).toEqual(value);
    expect(() => type.fromCell('plenty', {})).toThrow(CellError);
    expect(() => type.validate('12', {}, { rule })).toThrow(AttributeValueError);
  });
});
