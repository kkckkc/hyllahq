import { z } from 'zod';
import { CellError, defineAttributeType, fail } from './definition';

type Footprint = { kg: number; method: string };

/**
 * A plugin's attribute type, for tests: a carbon footprint with the method it was measured by,
 * held as an object and limited by a setting. `docs/attribute-types.md` walks through it.
 */
export const carbonFootprintType = defineAttributeType({
  code: 'carbon_footprint',
  label: 'Carbon footprint',
  hint: 'CO2e and method',
  configSchema: z.object({ max_kg: z.number().positive().optional() }),
  filterTests: ['range'],
  validate: (raw, { max_kg }, { rule }): Footprint => {
    const { kg, method } = (raw ?? {}) as Partial<Footprint>;
    if (typeof kg !== 'number' || !Number.isFinite(kg) || typeof method !== 'string') {
      return fail('Expected kg CO2e and a method');
    }
    if (max_kg !== undefined && kg > max_kg) rule(`Must be at most ${max_kg} kg`);
    return { kg, method };
  },
  normalise: ({ kg, method }) => ({ kg, method: method.trim().toUpperCase() }),
  number: value => (value as Footprint).kg,
  searchEntries: value => {
    const { method } = value as Footprint;
    return [{ key: method, text: method }];
  },
  toCell: value => {
    const { kg, method } = value as Footprint;
    return `${kg} ${method}`;
  },
  fromCell: cell => {
    const match = /^\s*(\d+(?:\.\d+)?)\s+(\S.*)$/.exec(cell);
    if (!match) throw new CellError(`'${cell}' is not a footprint, e.g. 4.2 ISO14067`);
    return { kg: Number(match[1]), method: match[2] };
  },
  display: value => `${(value as Footprint).kg} kg CO2e`
});
