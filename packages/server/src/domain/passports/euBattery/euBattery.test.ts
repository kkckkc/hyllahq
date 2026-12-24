import { BATTERY_CATEGORIES } from '@hyllahq/api-types/passportContract';
import { describe, expect, it } from 'vitest';
import { BATTERY_ATTRIBUTES } from '../batteryTemplate';
import { buildEuBattery, type EuBatteryInput, euLocaleOf } from './buildEuBattery';
import { checkEuBattery } from './checkEuBattery';
import evb from './examples/pub-batteries-evb.json' with { type: 'json' };
import ind from './examples/pub-batteries-ind.json' with { type: 'json' };
import lmt from './examples/pub-batteries-lmt.json' with { type: 'json' };
import { completeBattery } from './testBattery';

const input = (data: Record<string, unknown>, more: Partial<EuBatteryInput> = {}) => ({
  page: 'https://pim.example/api/public/passport/default/dpp/r/items/i/page',
  identifier: 'https://pim.example/api/public/dl/default/dpp/01/04006381333931/21/SN-1',
  registrant: 'Brand AB',
  serial: 'SN-1',
  batch: null,
  updatedAt: new Date('2026-12-24T10:00:00.000Z'),
  locales: [{ locale: 'en', data }],
  ...more
});

const problemsOf = (data: Record<string, unknown>) =>
  checkEuBattery(buildEuBattery(input(data))!, 'ev', data);

describe('the battery passport of the Commission', () => {
  it('accepts the examples of the Commission', () => {
    expect(checkEuBattery(evb, 'ev', {})).toEqual([]);
    expect(checkEuBattery(lmt, 'lmt', {})).toEqual([]);
    expect(checkEuBattery(ind, 'industrial', {})).toEqual([]);
  });

  it.each(BATTERY_CATEGORIES)('builds a valid passport of a complete %s battery', category => {
    const data = completeBattery(category);
    expect(checkEuBattery(buildEuBattery(input(data))!, category, data)).toEqual([]);
  });

  it('writes values as the format has them', () => {
    const data = { ...completeBattery('ev'), weight: { amount: 385500, unit: 'g' } };
    expect(buildEuBattery(input(data, { batch: 'B-7' }))).toMatchObject({
      granularity: 'item',
      lastUpdated: '2026-12-24T10:00:00.000Z',
      batteryWeight: { unit: 'kilogram', value: 385.5 },
      manufacturingDate: '2027-02',
      batteryChemistry: [{ value: 'lithiumIonNMC' }],
      criticalRawMaterials: ['cobalt'],
      powerLimit: [
        { unit: 'watt', value: 120000, valueRange: { lowerBound: 0, upperBound: 40.5 } }
      ],
      batteryIdentification: {
        serialNumber: 'SN-1',
        modelIdentifier: 'Model 1',
        batchNumber: 'B-7'
      },
      notInUseTemperatureRange: { valueRange: { lowerBound: -20, upperBound: 45 } }
    });
  });

  it('leaves the model out without a batch, and what only electric vehicles have', () => {
    const document = buildEuBattery(input({ ...completeBattery('lmt'), exhaustion_threshold: 80 }));
    expect(document).toMatchObject({ batteryIdentification: { serialNumber: 'SN-1' } });
    expect(document?.['batteryIdentification']).not.toHaveProperty('modelIdentifier');
    expect(document).not.toHaveProperty('capacityExhaustionThreshold');
  });

  it('has a text per language, without those that only fall back', () => {
    const data = completeBattery('ev');
    const document = buildEuBattery(
      input(data, {
        locales: [
          { locale: 'en', data },
          { locale: 'sv', data: { ...data, extinguishing_agent: 'Vatten' } },
          { locale: 'de', data }
        ]
      })
    );
    expect(document?.['extinguishingAgent']).toEqual({ 'en-IE': 'Water', 'sv-SE': 'Vatten' });
    expect(euLocaleOf('de-AT')).toBe('de-AT');
    expect(euLocaleOf('zh-Hant-TW')).toBe('zh-TW');
    expect(euLocaleOf('es-419')).toBeNull();
  });

  it('names the attribute of each thing that is missing', () => {
    const complete = completeBattery('ev');
    // What the template requires that the format does not
    const optional = ['hazardous_substances', 'model_identifier', 'warranty_period', 'marking'];
    for (const { field, label, needs, access } of BATTERY_ATTRIBUTES) {
      if (needs.ev !== 'required' || access !== undefined || field === 'category') continue;
      const { [field]: _, ...data } = complete;
      expect(problemsOf(data), field).toEqual(
        optional.includes(field) ? [] : [{ kind: 'missing', field: label, message: '' }]
      );
    }
    expect(buildEuBattery(input({}))).toBeNull();
  });

  it('names the attribute of a value the format refuses', () => {
    const complete = completeBattery('ev');
    expect(problemsOf({ ...complete, chemistry: ['other_chemistry'] })).toEqual([
      { kind: 'missing', field: 'Other battery chemistry', message: '' }
    ]);
    expect(problemsOf({ ...complete, manufacturer_email: 'nobody' })).toMatchObject([
      { kind: 'invalid', field: 'Manufacturer email' }
    ]);
    expect(problemsOf({ ...complete, country_of_manufacture: 'Sweden' })).toMatchObject([
      { kind: 'invalid', field: 'Country of manufacture' }
    ]);
  });
});
