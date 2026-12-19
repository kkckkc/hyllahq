import {
  isMeasurementFamily,
  measurementFamilies,
  type MeasurementFamily
} from './measurementUnits';

/** How ETIM writes some units, which the unit families write otherwise. */
const ALIASES: Record<string, string> = {
  '°C': 'C',
  '°F': 'F',
  L: 'l',
  'm²': 'm2',
  'm³': 'm3',
  'cm²': 'cm2',
  'cm³': 'ml',
  'mm²': 'mm2',
  'km²': 'km2',
  'ft²': 'ft2',
  'in²': 'in2',
  'in³': 'in3',
  'ft³': 'ft3'
};

/**
 * The measurement unit of an ETIM unit, found by the abbreviation the release gives it, or null
 * when the unit families hold no such unit. The codes of the units are not used, so that a unit
 * is recognised in every release.
 */
export const measurementOfAbbreviation = (
  abbreviation: string
): { family: MeasurementFamily; unit: string } | null => {
  const text = abbreviation.trim();
  const unit = ALIASES[text] ?? text;
  for (const [family, definition] of Object.entries(measurementFamilies)) {
    if (isMeasurementFamily(family) && Object.hasOwn(definition.units, unit)) {
      return { family, unit };
    }
  }
  return null;
};

/**
 * The measurement unit of a UN/ECE Recommendation 20 code, which is how BMEcat names the unit of an
 * ETIM feature value. Null for a code the unit families hold no unit for.
 */
export const measurementOfUnece = (code: string) => {
  const unit = UNECE[code.trim().toUpperCase()];
  return unit === undefined ? null : measurementOfAbbreviation(unit);
};

const UNECE: Record<string, string> = {
  MMT: 'mm',
  CMT: 'cm',
  MTR: 'm',
  KMT: 'km',
  INH: 'in',
  FOT: 'ft',
  YRD: 'yd',
  SMI: 'mi',
  MMK: 'mm2',
  CMK: 'cm2',
  MTK: 'm2',
  HAR: 'ha',
  KMK: 'km2',
  MTQ: 'm3',
  LTR: 'l',
  MLT: 'ml',
  CLT: 'cl',
  DLT: 'dl',
  GRM: 'g',
  KGM: 'kg',
  MGM: 'mg',
  TNE: 't',
  LBR: 'lb',
  ONZ: 'oz',
  CEL: '°C',
  FAH: '°F',
  KEL: 'K',
  WTT: 'W',
  KWT: 'kW',
  JOU: 'J',
  KJO: 'kJ',
  WHR: 'Wh',
  KWH: 'kWh'
};

const UNECE_OF_UNIT = new Map<string, string>(
  Object.entries(UNECE).flatMap(([code, abbreviation]) => {
    const measurement = measurementOfAbbreviation(abbreviation);
    return measurement ? [[measurement.unit, code] as [string, string]] : [];
  })
);

/** The UN/ECE Recommendation 20 code of a measurement unit, which BMEcat names a unit by. */
export const uneceOfMeasurement = (unit: string) => UNECE_OF_UNIT.get(unit) ?? null;
