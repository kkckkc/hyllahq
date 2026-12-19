import { t } from '../i18n/i18n';
import type { RelationField } from '@hyllahq/api-types/relationsContract';
import { codeFromLabel } from '@hyllahq/api-types/codeFromLabel';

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
    if (key === '') return t('relations.fieldNeedsName');
    if (keys.has(key)) return t('relations.duplicateField', { name: key });
    keys.add(key);
    if (isNumeric(draft.kind) && draft.min.trim() !== '' && Number.isNaN(Number(draft.min))) {
      return t('relations.minimumNumber', { field: draft.label });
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
  codes.length === 0 ? t('relations.anyEntity') : codes.join(', ');

/** A short description of the attributes of a relation type. */
export const describeFields = (fields: readonly RelationField[]) =>
  fields.length === 0 ? t('common.none') : fields.map(field => field.label).join(', ');
