import { attributeConfigSchemas } from '../attributesContract';
import { defineAttributeType, fail } from './definition';
import { listFromCell, plainCell } from './values';

export const entityReferenceType = defineAttributeType({
  code: 'entity_reference',
  label: 'Entity reference',
  hint: 'Points at records',
  configSchema: attributeConfigSchemas.entity_reference,
  filterTests: ['any_of', 'none_of', 'equals', 'not_equals', 'at_least', 'at_most'],
  configChangeProblem: (current, next) =>
    next.multiple === current.multiple
      ? undefined
      : 'Whether several entities can be linked cannot be changed',
  validate: (raw, { multiple }) => {
    const ids = multiple ? raw : [raw];
    if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string' || id === '')) {
      return fail(multiple ? 'Expected a list of entity ids' : 'Expected an entity id');
    }
    if (new Set(ids).size !== ids.length) fail('Entities must not repeat');
    return (multiple ? ids : ids[0]) as string | string[];
  },
  normalise: value => value,
  toCell: plainCell,
  fromCell: (cell, { multiple }) => (multiple ? listFromCell(cell) : cell.trim()),
  display: () => null
});
