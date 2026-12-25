import type { IdentifierType, PrimaryIdentifier } from '@hyllahq/api-types/identifierTypes';

/** An identifier type of an entity type, with how many records have identifiers of it. */
export type IdentifierTypeRow = IdentifierType & { usage_count: number };

export type IdentifierTypeChanges = {
  create: IdentifierType[];
  update: IdentifierType[];
  remove: string[];
};

const same = (a: IdentifierType, b: IdentifierType) => a.label === b.label && a.format === b.format;

/** What it takes to turn the saved identifier types into the draft ones. */
export const identifierTypeChanges = (
  saved: readonly IdentifierType[],
  draft: readonly IdentifierType[] | null
): IdentifierTypeChanges => {
  if (draft === null) return { create: [], update: [], remove: [] };
  const savedByCode = new Map(saved.map(type => [type.code, type]));
  const draftCodes = new Set(draft.map(type => type.code));
  return {
    create: draft.filter(type => !savedByCode.has(type.code)),
    update: draft.filter(type => {
      const existing = savedByCode.get(type.code);
      return existing !== undefined && !same(existing, type);
    }),
    remove: saved.filter(type => !draftCodes.has(type.code)).map(type => type.code)
  };
};

export const identifierTypesChanged = (
  saved: readonly IdentifierType[],
  draft: readonly IdentifierType[] | null
) => {
  const { create, update, remove } = identifierTypeChanges(saved, draft);
  return create.length + update.length + remove.length > 0;
};

export const samePrimaryIdentifier = (a: PrimaryIdentifier | null, b: PrimaryIdentifier | null) => {
  if (a === null || b === null) return a === b;
  if (a.kind === 'attribute') return b.kind === 'attribute' && a.attribute_id === b.attribute_id;
  return b.kind === 'identifier_type' && a.code === b.code;
};
