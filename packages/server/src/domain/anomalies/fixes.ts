import {
  isMeasurementFamily,
  normalizeMeasurement,
  unitsInFamily
} from '@hyllahq/api-types/measurementUnits';
import { type DetectorAttribute, type Finding, MIN_RATIO } from './detectors';

type Measurement = { amount: number; unit: string };
type Price = { amount: string; currency: string };

/** Without the noise of dividing binary fractions. */
const divided = (amount: number, factor: number) => Number((amount / factor).toPrecision(12));

/** Whether only the unit hinted at would make the amount usual, as not when metres and yards both would. */
const isOnlyUnit = (
  attribute: DetectorAttribute,
  value: Measurement,
  expected: Measurement,
  hinted: string
) => {
  const family = attribute.config['family'];
  if (typeof family !== 'string' || !isMeasurementFamily(family)) return false;
  const usual = normalizeMeasurement(family, expected.amount, expected.unit);
  const meant = normalizeMeasurement(family, value.amount, hinted);
  return unitsInFamily(family)
    .filter(unit => unit !== value.unit)
    .map(unit => normalizeMeasurement(family, value.amount, unit))
    .filter(x => Math.abs(Math.log(x / usual)) <= Math.log(MIN_RATIO))
    .every(x => Math.abs(x / meant - 1) < 1e-9);
};

/**
 * What the value of a statistical finding was obviously meant to be: the same amount in another
 * unit or with the decimal point moved, or the usual spelling. Undefined when it is not obvious,
 * as for a variant that differs from its siblings.
 */
export const obviousFix = (
  { kind, observation: { value }, currency, detail }: Finding,
  attribute: DetectorAttribute
): { value: unknown } | undefined => {
  if (kind === 'spelling_variant') return { value: detail.expected };
  const hint = detail.unit_hint;
  if (kind !== 'outlier' || hint === undefined) return undefined;
  if ('unit' in hint) {
    const measured = value as Measurement;
    return isOnlyUnit(attribute, measured, detail.expected as Measurement, hint.unit)
      ? { value: { amount: measured.amount, unit: hint.unit } }
      : undefined;
  }
  switch (attribute.type) {
    case 'number':
      return { value: divided(value as number, hint.factor) };
    case 'measurement': {
      const { amount, unit } = value as Measurement;
      return { value: { amount: divided(amount, hint.factor), unit } };
    }
    case 'price':
      return {
        value: (value as Price[]).map(price =>
          price.currency === currency
            ? { ...price, amount: String(divided(Number(price.amount), hint.factor)) }
            : price
        )
      };
    default:
      return undefined;
  }
};
