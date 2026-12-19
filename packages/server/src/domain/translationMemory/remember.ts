import { sourceScope } from '../values/valueScope';
import type { DatabaseAdapter } from '../../db/database';
import type { ValueCandidateDb } from '../values/db/valuesDatabase';
import { normalizeText } from './score';

type RememberedAttribute = { type: string; localizable: boolean };

/**
 * Keeps a translated value in the translation memory, with the source it was translated from.
 * Does nothing for a value that is not an active translation of a localizable text. With `ifNew`
 * an entry the value already has is left as it is. Run in the transaction that writes the value.
 */
export const rememberTranslation = async (
  db: DatabaseAdapter,
  chain: readonly string[],
  attribute: RememberedAttribute,
  candidate: ValueCandidateDb,
  { ifNew = false } = {}
) => {
  const { source_locale, source_sequence, value } = candidate;
  if (candidate.state !== 'active' || source_locale === null || source_sequence === null) return;
  if (!attribute.localizable || (attribute.type !== 'text' && attribute.type !== 'rich_text')) {
    return;
  }
  if (typeof value !== 'string' || value === '') return;
  const source = (
    await db.translations.sourceAt(
      candidate.workspace_id,
      chain,
      candidate.attribute_id,
      await sourceScope(db, candidate.workspace_id, source_locale, candidate),
      source_sequence
    )
  )?.value;
  if (typeof source !== 'string') return;
  const normalized = normalizeText(source);
  if (normalized === '') return;
  const entry = {
    workspace_id: candidate.workspace_id,
    entity_id: candidate.entity_id,
    attribute_id: candidate.attribute_id,
    locale: candidate.locale,
    catalog: candidate.catalog,
    channel: candidate.channel,
    source_locale,
    source_text: source,
    source_normalized: normalized,
    source_length: normalized.length,
    target_text: value,
    origin: candidate.source,
    updated_at: candidate.updated_at
  };
  await (ifNew ? db.translationMemory.rememberIfNew(entry) : db.translationMemory.remember(entry));
};
