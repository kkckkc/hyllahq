import { type IdentifierType, matchesIdentifierFormat } from '@hyllahq/api-types/identifierTypes';
import { t } from '../i18n/i18n';

const MAX_IDENTIFIER = 256;

/** The trimmed identifier, or the reason it cannot be saved. */
export const checkIdentifier = (
  draft: { system: string; identifier: string },
  /** What the entity type of the record allows */
  types: readonly IdentifierType[],
  existing: { system: string; id: string }[],
  /** The identifier being edited, which may keep its own place */
  editing?: { system: string; id: string }
): { ok: true; system: string; identifier: string } | { ok: false; message: string } => {
  const type = types.find(({ code }) => code === draft.system);
  const identifier = draft.identifier.trim();
  if (type === undefined) return { ok: false, message: t('catalog.enterTheSystemForExample') };
  if (identifier === '') return { ok: false, message: t('catalog.enterTheIdentifier') };
  if (identifier.length > MAX_IDENTIFIER) {
    return {
      ok: false,
      message: t('catalog.theIdentifierCanBeAt', { MAX_IDENTIFIER })
    };
  }
  const system = type.code;
  const same = (item: { system: string; id: string }) =>
    item.system === system && item.id === identifier;
  if (existing.some(item => same(item) && item !== editing)) {
    return { ok: false, message: t('catalog.theRecordAlreadyHasThis') };
  }
  if (!matchesIdentifierFormat(type.format, identifier)) {
    return {
      ok: false,
      message:
        type.format === 'gtin' ? t('catalog.identifierNotGtin') : t('catalog.identifierNotDigits')
    };
  }
  return { ok: true, system, identifier };
};
