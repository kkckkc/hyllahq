import type { RelationField } from '@hyllahq/api-types/relationsContract';
import { t } from '../i18n/i18n';

/** What is typed for an attribute of a relation type; its code is kept apart. */
export type FieldDraft = {
  label: string;
  kind: RelationField['kind'];
  required: boolean;
  /** The lowest allowed value, as typed; empty for none. */
  min: string;
};

export const fieldKinds = [
  'integer',
  'decimal',
  'text',
  'boolean'
] as const satisfies readonly RelationField['kind'][];

export const kindLabel = (kind: RelationField['kind']) =>
  ({
    integer: t('relations.wholeNumber'),
    decimal: t('relations.decimal'),
    text: t('relations.text'),
    boolean: t('relations.yesOrNo')
  })[kind];

/** The draft to edit a field, or to add one when it is null. */
export const toFieldDraft = (field: RelationField | null): FieldDraft => ({
  label: field?.label ?? '',
  kind: field?.kind ?? 'integer',
  required: field?.required ?? true,
  min: field?.min === undefined ? '' : String(field.min)
});

export const isNumeric = (kind: RelationField['kind']) => kind === 'integer' || kind === 'decimal';

/** What is wrong with a draft, or null; that it has no name yet is not told. */
export const fieldProblem = (
  key: string,
  draft: FieldDraft,
  takenKeys: readonly string[]
): string | null => {
  if (takenKeys.includes(key)) return t('relations.duplicateField', { name: key });
  if (isNumeric(draft.kind) && draft.min.trim() !== '' && Number.isNaN(Number(draft.min))) {
    return t('relations.minimumNumber', { field: draft.label });
  }
  return null;
};

export const toField = (key: string, draft: FieldDraft): RelationField => ({
  key,
  label: draft.label.trim(),
  kind: draft.kind,
  required: draft.required,
  ...(isNumeric(draft.kind) && draft.min.trim() !== '' ? { min: Number(draft.min) } : {})
});

/** A short description of the entity types allowed at an end. */
export const describeEntityTypes = (codes: readonly string[]) =>
  codes.length === 0 ? t('relations.anyEntity') : codes.join(', ');

/** A short description of the attributes of a relation type. */
export const describeFields = (fields: readonly RelationField[]) =>
  fields.length === 0 ? t('common.none') : fields.map(field => field.label).join(', ');
