import { CellError, defineAttributeType, fail } from '@hyllahq/api-types/attributeTypes/definition';
import { z } from 'zod';

/** In centimetres */
export type Dimensions = { length: number; width: number; height: number };

const sides = ['length', 'width', 'height'] as const;

const text = ({ length, width, height }: Dimensions) => `${length} x ${width} x ${height}`;

/** The attribute type of the example plugin, registered as `example.dimensions`. */
export const dimensionsType = defineAttributeType({
  code: 'dimensions',
  label: 'Dimensions',
  hint: 'Length, width and height in cm',
  configSchema: z.object({ max_side_cm: z.number().positive().optional() }),
  filterTests: ['range'],
  validate: (raw, { max_side_cm }, { rule }): Dimensions => {
    const value = (raw ?? {}) as Partial<Dimensions>;
    for (const side of sides) {
      const length = value[side];
      if (typeof length !== 'number' || !Number.isFinite(length) || length <= 0) {
        return fail('Expected a length, width and height above zero');
      }
      if (max_side_cm !== undefined && length > max_side_cm) {
        rule(`No side may be longer than ${max_side_cm} cm`);
      }
    }
    return value as Dimensions;
  },
  normalise: ({ length, width, height }) => ({ length, width, height }),
  // Records are filtered and sorted on the volume in litres
  number: value => {
    const { length, width, height } = value as Dimensions;
    return (length * width * height) / 1000;
  },
  searchEntries: value => [{ key: text(value as Dimensions), text: text(value as Dimensions) }],
  toCell: value => text(value as Dimensions),
  fromCell: cell => {
    const parts = cell.split('x').map(part => Number(part.trim()));
    if (parts.length !== 3 || parts.some(part => !Number.isFinite(part))) {
      throw new CellError(`'${cell}' is not dimensions, e.g. 30 x 20 x 10`);
    }
    const [length, width, height] = parts;
    return { length, width, height };
  },
  display: value => `${text(value as Dimensions)} cm`
});
