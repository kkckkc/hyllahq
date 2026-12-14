import { t } from '../i18n/i18n';
const MAX_SYSTEM = 64;
const MAX_IDENTIFIER = 256;

/** The trimmed identifier, or the reason it cannot be saved. */
export const checkIdentifier = (
  draft: { system: string; identifier: string },
  existing: { system: string; id: string }[],
  /** The identifier being edited, which may keep its own place */
  editing?: { system: string; id: string }
): { ok: true; system: string; identifier: string } | { ok: false; message: string } => {
  const system = draft.system.trim();
  const identifier = draft.identifier.trim();
  if (system === '') return { ok: false, message: t('catalog.enterTheSystemForExample') };
  if (identifier === '') return { ok: false, message: t('catalog.enterTheIdentifier') };
  if (system.length > MAX_SYSTEM) {
    return {
      ok: false,
      message: t('catalog.theSystemCanBeAt', { MAX_SYSTEM })
    };
  }
  if (identifier.length > MAX_IDENTIFIER) {
    return {
      ok: false,
      message: t('catalog.theIdentifierCanBeAt', { MAX_IDENTIFIER })
    };
  }
  const same = (item: { system: string; id: string }) =>
    item.system === system && item.id === identifier;
  if (existing.some(item => same(item) && item !== editing)) {
    return { ok: false, message: t('catalog.theRecordAlreadyHasThis') };
  }
  return { ok: true, system, identifier };
};
