import { fromDecimalText } from '../i18n/decimalText';
import { format, t } from '../i18n/i18n';
import type { EntityRelation, RelationType } from '@hyllahq/api-types/relationsContract';

export type RelationGroup = {
  key: string;
  /** How this record's end reads: the type's source label when outgoing, else its target label */
  label: string;
  direction: EntityRelation['direction'];
  relations: EntityRelation[];
};

/** Groups the relations of a record by type and direction, in the order of the types. */
export const groupRelations = (
  relations: EntityRelation[],
  types: RelationType[]
): RelationGroup[] => {
  const groups = new Map<string, RelationGroup>();
  for (const item of relations) {
    const type = types.find(candidate => candidate.code === item.relation.type_code);
    const key = `${item.relation.type_code}:${item.direction}`;
    const group = groups.get(key) ?? {
      key,
      label:
        (item.direction === 'outgoing' ? type?.source_label : type?.target_label) ??
        item.relation.type_code,
      direction: item.direction,
      relations: []
    };
    group.relations.push(item);
    groups.set(key, group);
  }
  const rank = (group: RelationGroup) => {
    const index = types.findIndex(type => group.key.startsWith(`${type.code}:`));
    return index === -1 ? types.length : index;
  };
  return [...groups.values()].sort(
    (a, b) => rank(a) - rank(b) || a.direction.localeCompare(b.direction)
  );
};

export type RelationOption = {
  type: RelationType;
  /** `outgoing`: this record is the source; `incoming`: this record is the target */
  direction: EntityRelation['direction'];
  /** What this record is called in the relation */
  label: string;
  /** Entity type codes allowed for the record at the other end; empty means any */
  otherTypes: string[];
};

/** The ways a record of the given entity type can take part in a relation. */
export const relationOptions = (types: RelationType[], entityTypeCode: string): RelationOption[] =>
  types.flatMap((type): RelationOption[] => {
    const options: RelationOption[] = [];
    const allows = (list: string[]) => list.length === 0 || list.includes(entityTypeCode);
    if (allows(type.source_entity_types)) {
      options.push({
        type,
        direction: 'outgoing',
        label: type.source_label,
        otherTypes: type.target_entity_types
      });
    }
    if (allows(type.target_entity_types)) {
      options.push({
        type,
        direction: 'incoming',
        label: type.target_label,
        otherTypes: type.source_entity_types
      });
    }
    return options;
  });

/**
 * The data of a new relation from the text typed for each field. Empty optional fields are left
 * out; the message names the first field that is required but empty or not a number.
 */
export const relationData = (
  fields: RelationType['fields'],
  drafts: Record<string, string>
):
  | { ok: true; data: Record<string, number | string | boolean> }
  | { ok: false; message: string } => {
  const data: Record<string, number | string | boolean> = {};
  for (const field of fields) {
    const text = (drafts[field.key] ?? '').trim();
    if (field.kind === 'boolean') {
      data[field.key] = text === 'true';
    } else if (text === '') {
      if (field.required)
        return { ok: false, message: t('catalog.fieldRequired', { field: field.label }) };
    } else if (field.kind === 'text') {
      data[field.key] = text;
    } else {
      const value = Number(fromDecimalText(text));
      if (!Number.isFinite(value) || (field.kind === 'integer' && !Number.isInteger(value))) {
        return {
          ok: false,
          message: t(
            field.kind === 'integer' ? 'catalog.fieldWholeNumber' : 'catalog.fieldNumber',
            {
              field: field.label
            }
          )
        };
      }
      if (field.min !== undefined && value < field.min) {
        return {
          ok: false,
          message: t('catalog.fieldAtLeast', {
            field: field.label,
            min: format().number(field.min)
          })
        };
      }
      data[field.key] = value;
    }
  }
  return { ok: true, data };
};
