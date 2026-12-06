import type { RelationField } from '@hyllahq/api-types/relationsContract';
import { codeFromLabel } from '../attributes/attributeDraft';

export type FieldDraft = {
  label: string;
  kind: RelationField['kind'];
  required: boolean;
  /** The lowest allowed value, as typed; empty for none. */
  min: string;
};

export const emptyFieldDraft = (): FieldDraft => ({
  label: '',
  kind: 'integer',
  required: true,
  min: ''
});

const isNumeric = (kind: RelationField['kind']) => kind === 'integer' || kind === 'decimal';

/** The first problem with the field drafts, or null when they can be saved. */
export const fieldsProblem = (drafts: readonly FieldDraft[]): string | null => {
  const keys = new Set<string>();
  for (const draft of drafts) {
    const key = codeFromLabel(draft.label);
    if (key === '') return 'Every field needs a name that starts with a letter';
    if (keys.has(key)) return `More than one field is called '${key}'`;
    keys.add(key);
    if (isNumeric(draft.kind) && draft.min.trim() !== '' && Number.isNaN(Number(draft.min))) {
      return `The minimum of '${draft.label}' must be a number`;
    }
  }
  return null;
};

export const toFields = (drafts: readonly FieldDraft[]): RelationField[] =>
  drafts.map(draft => ({
    key: codeFromLabel(draft.label),
    label: draft.label.trim(),
    kind: draft.kind,
    required: draft.required,
    ...(isNumeric(draft.kind) && draft.min.trim() !== '' ? { min: Number(draft.min) } : {})
  }));

/** A short description of the entity types allowed at an end. */
export const describeEntityTypes = (codes: readonly string[]) =>
  codes.length === 0 ? 'Any entity' : codes.join(', ');

/** A short description of the attributes of a relation type. */
export const describeFields = (fields: readonly RelationField[]) =>
  fields.length === 0 ? 'None' : fields.map(field => field.label).join(', ');
