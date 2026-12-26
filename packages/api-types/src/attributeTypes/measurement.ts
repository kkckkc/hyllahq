import { attributeConfigSchemas } from '../attributesContract';
import { normalizeMeasurement } from '../measurementUnits';
import { validateMeasurement } from '../validation';
import { CellError, defineAttributeType, fail } from './definition';
import { isRecord, numberFromCell } from './values';

type Measurement = { amount: number; unit: string };

export const measurementType = defineAttributeType({
  code: 'measurement',
  label: 'Measurement',
  hint: 'Number with unit',
  configSchema: attributeConfigSchemas.measurement,
  filterTests: ['equals', 'not_equals', 'range'],
  configChangeProblem: (current, next) =>
    next.family === current.family ? undefined : 'The unit family cannot be changed',
  validate: (raw, config, { rule }): Measurement => {
    if (!isRecord(raw) || typeof raw['amount'] !== 'number' || !Number.isFinite(raw['amount'])) {
      return fail('Expected an amount and a unit');
    }
    const { amount, unit } = raw as { amount: number; unit: unknown };
    if (typeof unit !== 'string') return fail('Expected an amount and a unit');
    try {
      normalizeMeasurement(config.family, amount, unit);
    } catch {
      return fail(`'${unit}' is not a ${config.family} unit`);
    }
    rule(validateMeasurement(config, amount, unit));
    return { amount, unit };
  },
  normalise: value => value,
  number: (value, config) => {
    const { amount, unit } = value as Measurement;
    return normalizeMeasurement(config.family, amount, unit);
  },
  toCell: value => {
    const { amount, unit } = value as Measurement;
    return `${amount} ${unit}`;
  },
  fromCell: cell => {
    const match = /^\s*(\S+)\s+(\S+)\s*$/.exec(cell);
    if (!match) throw new CellError(`'${cell}' is not an amount and a unit, e.g. 12.5 kg`);
    return { amount: numberFromCell(match[1] as string), unit: match[2] };
  },
  display: () => null
});
