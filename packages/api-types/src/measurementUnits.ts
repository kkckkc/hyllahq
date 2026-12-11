/**
 * Built-in measurement families. A unit converts to its family's base unit as
 * `base = amount * factor + offset`, which also covers temperature scales.
 */
type UnitDefinition = { label: string; factor: number; offset?: number };

type FamilyDefinition = {
  label: string;
  baseUnit: string;
  units: Record<string, UnitDefinition>;
};

export const measurementFamilies = {
  length: {
    label: 'Length',
    baseUnit: 'm',
    units: {
      mm: { label: 'Millimetre', factor: 0.001 },
      cm: { label: 'Centimetre', factor: 0.01 },
      m: { label: 'Metre', factor: 1 },
      km: { label: 'Kilometre', factor: 1000 },
      in: { label: 'Inch', factor: 0.0254 },
      ft: { label: 'Foot', factor: 0.3048 },
      yd: { label: 'Yard', factor: 0.9144 },
      mi: { label: 'Mile', factor: 1609.344 }
    }
  },
  area: {
    label: 'Area',
    baseUnit: 'm2',
    units: {
      mm2: { label: 'Square millimetre', factor: 1e-6 },
      cm2: { label: 'Square centimetre', factor: 1e-4 },
      m2: { label: 'Square metre', factor: 1 },
      ha: { label: 'Hectare', factor: 10000 },
      km2: { label: 'Square kilometre', factor: 1e6 },
      in2: { label: 'Square inch', factor: 0.00064516 },
      ft2: { label: 'Square foot', factor: 0.09290304 }
    }
  },
  volume: {
    label: 'Volume',
    baseUnit: 'l',
    units: {
      ml: { label: 'Millilitre', factor: 0.001 },
      cl: { label: 'Centilitre', factor: 0.01 },
      dl: { label: 'Decilitre', factor: 0.1 },
      l: { label: 'Litre', factor: 1 },
      m3: { label: 'Cubic metre', factor: 1000 },
      in3: { label: 'Cubic inch', factor: 0.016387064 },
      floz: { label: 'US fluid ounce', factor: 0.0295735295625 },
      gal: { label: 'US gallon', factor: 3.785411784 }
    }
  },
  weight: {
    label: 'Weight',
    baseUnit: 'kg',
    units: {
      mg: { label: 'Milligram', factor: 1e-6 },
      g: { label: 'Gram', factor: 0.001 },
      kg: { label: 'Kilogram', factor: 1 },
      t: { label: 'Tonne', factor: 1000 },
      oz: { label: 'Ounce', factor: 0.028349523125 },
      lb: { label: 'Pound', factor: 0.45359237 }
    }
  },
  temperature: {
    label: 'Temperature',
    baseUnit: 'K',
    units: {
      K: { label: 'Kelvin', factor: 1 },
      C: { label: 'Degree Celsius', factor: 1, offset: 273.15 },
      F: {
        label: 'Degree Fahrenheit',
        factor: 5 / 9,
        offset: (459.67 * 5) / 9
      }
    }
  },
  power: {
    label: 'Power',
    baseUnit: 'W',
    units: {
      W: { label: 'Watt', factor: 1 },
      kW: { label: 'Kilowatt', factor: 1000 },
      hp: { label: 'Horsepower', factor: 745.69987158227 }
    }
  },
  energy: {
    label: 'Energy',
    baseUnit: 'J',
    units: {
      J: { label: 'Joule', factor: 1 },
      kJ: { label: 'Kilojoule', factor: 1000 },
      Wh: { label: 'Watt-hour', factor: 3600 },
      kWh: { label: 'Kilowatt-hour', factor: 3.6e6 }
    }
  }
} as const satisfies Record<string, FamilyDefinition>;

export type MeasurementFamily = keyof typeof measurementFamilies;

export const measurementFamilyNames = Object.keys(measurementFamilies) as [
  MeasurementFamily,
  ...MeasurementFamily[]
];

export const isMeasurementFamily = (value: string): value is MeasurementFamily =>
  Object.hasOwn(measurementFamilies, value);

const unitsOf = (family: MeasurementFamily): Record<string, UnitDefinition> =>
  measurementFamilies[family].units;

export const unitsInFamily = (family: MeasurementFamily): string[] => Object.keys(unitsOf(family));

export const isUnitInFamily = (family: MeasurementFamily, unit: string): boolean =>
  Object.hasOwn(unitsOf(family), unit);

// Conversion factors are not exactly representable, so results are trimmed to remove noise such
// as 0.30000000000000004
const tidy = (value: number) => Number(value.toPrecision(12));

const definition = (family: MeasurementFamily, unit: string): UnitDefinition => {
  if (!isUnitInFamily(family, unit)) {
    throw new Error(`'${unit}' is not a ${family} unit`);
  }
  return unitsOf(family)[unit] as UnitDefinition;
};

/** The amount expressed in the base unit of the family. */
export const normalizeMeasurement = (family: MeasurementFamily, amount: number, unit: string) => {
  const { factor, offset = 0 } = definition(family, unit);
  return tidy(amount * factor + offset);
};

export const convertMeasurement = (
  family: MeasurementFamily,
  amount: number,
  from: string,
  to: string
) => {
  const source = definition(family, from);
  const target = definition(family, to);
  const base = amount * source.factor + (source.offset ?? 0);
  return tidy((base - (target.offset ?? 0)) / target.factor);
};
