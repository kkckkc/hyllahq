import { isDeepStrictEqual } from 'node:util';
import type { RelationField } from '@hyllahq/api-types/relationsContract';
import type { RelationDb, RelationEndCount, RelationTypeDb } from './db/relationsDatabase';
import { hasRelationCycle, isEntityTypeAllowed, validateRelationData } from './relationRules';

type Structure = Pick<
  RelationTypeDb,
  'source_entity_types' | 'target_entity_types' | 'fields' | 'unique_endpoint_pair' | 'acyclic'
>;

type Relation = Pick<RelationDb, 'source_entity_id' | 'target_entity_id' | 'data'>;

export const structureOf = (type: Structure): Structure => ({
  source_entity_types: type.source_entity_types,
  target_entity_types: type.target_entity_types,
  fields: type.fields,
  unique_endpoint_pair: type.unique_endpoint_pair,
  acyclic: type.acyclic
});

const relationsText = (count: number, one: string, many: string) =>
  count === 1 ? `1 relation ${one}` : `${count} relations ${many}`;

/** Whether the value a relation has for the field, or has not, is allowed by it. */
const fits = (field: RelationField, { data }: Relation) => {
  const value = data[field.key];
  return validateRelationData([field], value === undefined ? {} : { [field.key]: value }) === null;
};

const fieldProblems = (before: Structure, after: Structure, relations: readonly Relation[]) => {
  const problems: string[] = [];
  const next = new Map(after.fields.map(field => [field.key, field]));
  for (const { key, label } of before.fields) {
    if (next.has(key)) continue;
    const count = relations.filter(relation => relation.data[key] !== undefined).length;
    if (count > 0) {
      problems.push(`${relationsText(count, 'has', 'have')} a value for '${label}'`);
    }
  }
  const previous = new Map(before.fields.map(field => [field.key, field]));
  for (const field of after.fields) {
    if (isDeepStrictEqual(previous.get(field.key), field)) continue;
    const failing = relations.filter(relation => !fits(field, relation));
    const missing = failing.filter(relation => relation.data[field.key] === undefined).length;
    if (missing > 0) {
      problems.push(`${relationsText(missing, 'has', 'have')} no value for '${field.label}'`);
    }
    if (failing.length > missing) {
      problems.push(
        `${relationsText(failing.length - missing, 'has', 'have')} a value for '${field.label}' that would not be allowed`
      );
    }
  }
  return problems;
};

const endProblems = (before: Structure, after: Structure, ends: readonly RelationEndCount[]) =>
  ends.flatMap(({ side, code, label, count }) => {
    const [was, is] =
      side === 'source'
        ? [before.source_entity_types, after.source_entity_types]
        : [before.target_entity_types, after.target_entity_types];
    return isEntityTypeAllowed(was, code) && !isEntityTypeAllowed(is, code)
      ? [`${relationsText(count, 'has', 'have')} a ${side} of type '${label}'`]
      : [];
  });

/**
 * What keeps a relation type from getting a new structure: the relations that fit the old one and
 * would not fit the new one. Empty when the change can be made.
 */
export const structureProblems = (
  before: Structure,
  after: Structure,
  relations: readonly Relation[],
  ends: readonly RelationEndCount[]
): string[] => {
  const problems = [
    ...endProblems(before, after, ends),
    ...fieldProblems(before, after, relations)
  ];
  if (after.unique_endpoint_pair && !before.unique_endpoint_pair) {
    const pairs = new Set(relations.map(r => `${r.source_entity_id} ${r.target_entity_id}`));
    const repeated = relations.length - pairs.size;
    if (repeated > 0) {
      problems.push(
        relationsText(repeated, 'repeats another between', 'repeat others between') +
          ' the same two entities'
      );
    }
  }
  if (after.acyclic && !before.acyclic && hasRelationCycle(relations)) {
    problems.push('Some relations form a cycle');
  }
  return problems;
};
