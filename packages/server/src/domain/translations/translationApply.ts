import { translationSource } from '@hyllahq/api-types/attributeOwnership';
import type { DatabaseAdapter } from '../../db/database';
import { setAsideOutranking } from '../values/setAside';
import { setValue, ValueError, type WriteContext } from '../values/valueService';
import type { TranslationJobDb, TranslationJobItemDb } from './db/translationsDatabase';

/**
 * Writes a translation a service returned as the value of `translation:<service>`, recording the
 * source it was translated from as it was sent: if the source has changed since, the translation
 * shows as outdated. A value set by hand, by AI or by another service that would still be shown is
 * set aside; a rule or an import with precedence stands, and the translation is refused.
 */
export const applyTranslation = async (
  tx: DatabaseAdapter,
  context: Omit<WriteContext, 'workspaceId' | 'rawRef'>,
  job: TranslationJobDb,
  item: TranslationJobItemDb,
  value: unknown
) => {
  const address = {
    entityId: item.entity_id,
    attributeId: item.attribute_id,
    locale: job.locale,
    catalog: item.catalog,
    channel: item.channel,
    source: translationSource(job.service)
  };
  // The job is where the rest of the provenance is kept
  const writer: WriteContext = { ...context, workspaceId: job.workspace_id, rawRef: job.id };
  await setAsideOutranking(
    tx,
    writer,
    address,
    value,
    source => new ValueError(`The value of '${source}' has precedence and would still be shown`)
  );
  await setValue(tx, writer, address, value, {
    sourceLocale: job.source_locale,
    sourceSequence: item.source_sequence
  });
};
