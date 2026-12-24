import { convertMeasurement } from '@hyllahq/api-types/measurementUnits';
import type { BatteryCategory } from '@hyllahq/api-types/passportContract';
import {
  BATTERY_CHEMISTRIES,
  CHEMICAL_SYMBOLS,
  CRITICAL_RAW_MATERIALS,
  type EuCode,
  euCodeOf
} from './euCodes';

const SEMANTICS = 'https://repository.product-passport.ec.europa.eu/semantics';
const RELEASE = '2.0.0';

/** The Commission's code of each category: `schema` in addresses, `registry` in a submission. */
export const EU_SUBGROUPS = {
  ev: { schema: 'evb', registry: 'EVB', category: 'electricVehicleBattery' },
  lmt: { schema: 'lmt', registry: 'LMT', category: 'lightMeansOfTransportBattery' },
  industrial: { schema: 'ind', registry: 'IND', category: 'industrialBattery' }
} as const satisfies Record<
  BatteryCategory,
  { schema: string; registry: string; category: string }
>;

export type EuSubgroup = (typeof EU_SUBGROUPS)[BatteryCategory]['registry'];

type Data = Readonly<Record<string, unknown>>;

export type EuBatteryInput = {
  /** The address of the passport page */
  page: string;
  /** The unique product identifier, as it is or will be registered */
  identifier: string;
  registrant: string;
  serial: string;
  batch: string | null;
  updatedAt: Date;
  /** The fields of the battery passport for each locale of the channel, the main one first */
  locales: readonly { locale: string; data: Data }[];
};

export type EuBattery = Record<string, unknown>;

/** The languages the EU does not mean the most likely region of. */
const EU_REGIONS: Record<string, string> = { en: 'IE', pt: 'PT' };

/** A locale as the Commission writes it, `sv-SE`; null for one that it has no way to write. */
export const euLocaleOf = (locale: string): string | null => {
  let parsed: Intl.Locale;
  try {
    parsed = new Intl.Locale(locale === '' ? 'en' : locale);
  } catch {
    return null;
  }
  const region = parsed.region ?? EU_REGIONS[parsed.language] ?? parsed.maximize().region;
  const code = `${parsed.language}-${region}`;
  return /^[a-z]{2}-[A-Z]{2}$/.test(code) ? code : null;
};

const textOf = (value: unknown) =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;

const rowsOf = (value: unknown) =>
  Array.isArray(value) ? (value as Record<string, unknown>[]) : [];

/** A number, which a cell of a table holds as a text such as `19.90`. */
const numberOf = (value: unknown) => {
  if (typeof value === 'number') return value;
  return typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value) ? Number(value) : undefined;
};

const quantity = (given: unknown, unit: string) => {
  const value = numberOf(given);
  return value === undefined ? undefined : { unit, value };
};

const measured = (value: unknown, family: 'weight' | 'temperature', unit: string) => {
  const { amount, unit: from } = (value ?? {}) as { amount?: unknown; unit?: unknown };
  if (typeof amount !== 'number' || typeof from !== 'string') return undefined;
  try {
    return convertMeasurement(family, amount, from, unit);
  } catch {
    return undefined;
  }
};

const temperatures = (from: unknown, to: unknown) => {
  const lowerBound = numberOf(from);
  const upperBound = numberOf(to);
  return lowerBound === undefined || upperBound === undefined
    ? undefined
    : { observedCharacteristic: 'temperature', lowerBound, upperBound, unit: 'degreeCelsius' };
};

/** The object without what is not there; undefined when nothing is. */
const compact = (object: Record<string, unknown>) => {
  const entries = Object.entries(object).filter(([, value]) => value !== undefined);
  return entries.length === 0 ? undefined : Object.fromEntries(entries);
};

const listOf = <T>(items: readonly T[]) => (items.length === 0 ? undefined : items);

const codesOf = (codes: readonly EuCode[], none: string, options: readonly unknown[]) => {
  const chosen = [...new Set(options.map(option => euCodeOf(codes, option)))];
  // 'None' next to something else says nothing
  return listOf(chosen.length > 1 ? chosen.filter(code => code !== none) : chosen);
};

const CONTENT_TYPES: Record<string, string> = { pdf: 'application/pdf', html: 'text/html' };

export const categoryOf = (data: Data): BatteryCategory | null => {
  const category = data['category'];
  return typeof category === 'string' && Object.hasOwn(EU_SUBGROUPS, category)
    ? (category as BatteryCategory)
    : null;
};

/**
 * The passport of one battery in the format of the Commission: its public JSON Schemas for
 * batteries, release 2.0.0. The fields are those the battery template gives a channel. What is
 * missing or cannot be read is left out, for `checkEuBattery` to report. Null when the data
 * names no category, without which there is no format.
 */
export const buildEuBattery = (input: EuBatteryInput): EuBattery | null => {
  const data = input.locales[0]?.data ?? {};
  const category = categoryOf(data);
  if (category === null) return null;
  const subgroup = EU_SUBGROUPS[category];

  const localized = (field: string) => {
    const texts = new Map<string, string>();
    for (const { locale, data: values } of input.locales) {
      const language = euLocaleOf(locale);
      const text = textOf(values[field]);
      // A text that is the same as an earlier one is that locale's, which this one falls back to
      if (language === null || text === undefined || [...texts.values()].includes(text)) continue;
      if (!texts.has(language)) texts.set(language, text);
    }
    return texts.size === 0 ? undefined : Object.fromEntries(texts);
  };

  const model = textOf(data['model_identifier']);
  const chemistries = [data['chemistry'] ?? []].flat();
  const symbols = [data['marking'] ?? []].flat();
  const warranty = data['warranty_period'];
  const hazardous = rowsOf(data['hazardous_substances']).flatMap(row => {
    const substance = textOf(row['substance']);
    if (substance === undefined || substance.toLowerCase() === 'none') return [];
    const cas = textOf(row['cas_number']);
    return [cas === undefined ? substance : `${substance} (CAS ${cas})`];
  });

  return compact({
    digitalProductPassportId: input.page,
    uniqueProductIdentifier: input.identifier,
    granularity: 'item',
    dppStatus: 'validStatus',
    lastUpdated: input.updatedAt.toISOString(),
    contentSpecificationIds: [
      `${SEMANTICS}/core/${RELEASE}`,
      `${SEMANTICS}/products/batteries/${RELEASE}`,
      `${SEMANTICS}/products/batteries/subgroups/${subgroup.schema}/${RELEASE}`
    ],
    registrantIdentity: textOf(input.registrant),
    manufacturerIdentification: compact({ manufacturerName: textOf(data['manufacturer']) }),
    manufacturerPostalAddress: textOf(data['manufacturer_address']),
    manufacturerContactDetails: compact({
      manufacturerWebsite: textOf(data['manufacturer_website']),
      manufacturerEmail: textOf(data['manufacturer_email'])
    }),
    batteryCategory: subgroup.category,
    batteryIdentification: compact({
      serialNumber: input.serial,
      // The format has a model and a batch together or not at all
      ...(model !== undefined && input.batch !== null
        ? { modelIdentifier: model, batchNumber: input.batch }
        : {})
    }),
    manufacturingPlace: compact({
      manufacturingLocality: textOf(data['place_of_manufacture']),
      manufacturingCountry: textOf(data['country_of_manufacture'])
    }),
    manufacturingDate: textOf(data['date_of_manufacture'])?.slice(0, 7),
    batteryWeight: quantity(measured(data['weight'], 'weight', 'kg'), 'kilogram'),
    batteryCapacity: quantity(data['rated_capacity'], 'ampereHour'),
    batteryChemistry: listOf(
      [...new Set(chemistries)].map(option => {
        const value = euCodeOf(BATTERY_CHEMISTRIES, option);
        return value === 'otherChemistry'
          ? compact({ value, otherValue: textOf(data['other_chemistry']) })
          : { value };
      })
    ),
    hazardousSubstances: listOf([...new Set(hazardous)]),
    extinguishingAgent: localized('extinguishing_agent'),
    criticalRawMaterials: codesOf(
      CRITICAL_RAW_MATERIALS,
      'none',
      rowsOf(data['critical_raw_materials']).map(row => row['material'])
    ),
    renewableContentShare: quantity(data['renewable_content'], 'percent'),
    minimalVoltage: quantity(data['minimum_voltage'], 'volt'),
    nominalVoltage: quantity(data['nominal_voltage'], 'volt'),
    maximumVoltage: quantity(data['maximum_voltage'], 'volt'),
    originalPowerCapability: quantity(data['original_power'], 'watt'),
    powerLimit: listOf(
      rowsOf(data['power_limits']).flatMap(row => {
        const power = quantity(row['power'], 'watt');
        const valueRange = temperatures(row['temperature_min'], row['temperature_max']);
        return power === undefined ? [] : [{ ...power, ...(valueRange && { valueRange }) }];
      })
    ),
    notInUseTemperatureRange: compact({
      notInUseTemperatureRangeTest: localized('idle_temperature_reference_test'),
      valueRange: temperatures(
        measured(data['idle_temperature_min'], 'temperature', 'C'),
        measured(data['idle_temperature_max'], 'temperature', 'C')
      )
    }),
    // The format has no warranty of nothing
    commercialWarrantyPeriod: warranty === 0 ? undefined : quantity(warranty, 'month'),
    internalCellResistance: quantity(data['cell_resistance'], 'ohm'),
    internalPackResistance: quantity(data['pack_resistance'], 'ohm'),
    cycleLifeDischargeCRate: quantity(data['cycle_life_discharge_c_rate'], 'reciprocalHour'),
    // Every battery has it since 18 August 2025, under Article 13(4)
    separateCollectionSymbol: true,
    chemicalSymbol: codesOf(CHEMICAL_SYMBOLS, 'noneSymbol', symbols),
    euDeclarationOfConformity: listOf(
      rowsOf(data['declaration_of_conformity']).map(row => {
        const language = textOf(row['language']);
        return compact({
          resourceTitle: 'EU declaration of conformity',
          contentType: CONTENT_TYPES[String(row['content_type'])],
          url: textOf(row['url']),
          language: language === undefined ? undefined : (euLocaleOf(language) ?? undefined),
          checksum: {
            algorithm: 'spdx:checksumAlgorithm_sha256',
            checksumValue: String(row['sha256'] ?? '').toLowerCase()
          }
        });
      })
    ),
    wasteBatteryPreventionManagementInfo: localized('waste_information'),
    expectedLifetimeCycles: data['expected_lifetime_cycles'],
    cycleLifeReferenceTest: localized('lifetime_reference_test'),
    // The format refuses it for the other categories
    capacityExhaustionThreshold:
      category === 'ev' ? quantity(data['exhaustion_threshold'], 'percent') : undefined,
    initialRoundTripEnergyEfficiency: quantity(data['initial_efficiency'], 'percent'),
    roundTripEfficiencyAtHalfCycleLife: quantity(data['half_life_efficiency'], 'percent'),
    cycleLifeChargeCRate: quantity(data['cycle_life_c_rate'], 'reciprocalHour')
  })!;
};
