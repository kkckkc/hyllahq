import type { Access } from '@hyllahq/api-types/permissions';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { TranslationSegment } from '../../plugins/translationServices';
import {
  type ExternalConnectorEnv,
  isExternalConnector,
  loadExternalTranslationService
} from '../externalConnectors/externalConnector';
import { PermanentJobError } from '../jobs/jobRetry';
import { createAssistant } from '../translationMemory/assistance';
import { readTitles } from '../variants/variantTree';
import { readValues } from '../values/valueService';
import type { ValueScope } from '../values/valueScope';
import { toStored } from '../values/valuesOrpc';
import { valueReachesOf } from '../workspace/recordAccess';
import { findExternalTranslationService } from './externalTranslationServices';
import { requireTranslatable, TRANSLATABLE } from './translationService';

const badRequest = (message: string) => new ORPCError('BAD_REQUEST', { message });

/** How long the editor waits for a suggestion. */
const SUGGEST_TIMEOUT_MS = 20_000;

/**
 * Translates one value with a sandboxed service, for the editor to accept. Nothing is written. The
 * service gets what the caller may read: the glossary terms of the source and earlier translations.
 */
export const suggestTranslation = async (
  db: DatabaseAdapter,
  external: ExternalConnectorEnv,
  access: Access,
  workspace: string,
  input: { service: string; entity_id: string; attribute_id: string } & ValueScope
) => {
  if (!isExternalConnector(input.service)) {
    throw badRequest('Only sandboxed translation services can suggest a translation');
  }
  const installed = await findExternalTranslationService(db, workspace, input.service);
  if (!installed) throw new ORPCError('NOT_FOUND', { message: 'Translation service not found' });
  const locale = await requireTranslatable(db, workspace, input.locale);
  const attribute = (await db.attributes.listAttributes(workspace, true)).find(
    found => found.id === input.attribute_id
  );
  if (!attribute || !TRANSLATABLE.has(attribute.type)) {
    throw badRequest('The attribute cannot be translated');
  }
  const catalog = toStored(input.catalog);
  const channel = toStored(input.channel);
  const reaches = await valueReachesOf(db, access, workspace, [input.entity_id]);
  const source = (
    await readValues(
      db,
      workspace,
      input.entity_id,
      { locale: locale.fallback_code, catalog, channel },
      { readable: reaches(input.entity_id) }
    )
  ).find(value => value.attribute_id === input.attribute_id)?.value;
  if (typeof source !== 'string' || source === '') {
    throw badRequest('There is nothing to translate');
  }

  const assistant = await createAssistant(
    db,
    workspace,
    { locale: locale.code, sourceLocale: locale.fallback_code },
    access
  );
  const glossary = assistant.glossary(source);
  const memory = await assistant.memory({
    entity_id: input.entity_id,
    attribute_id: input.attribute_id,
    catalog,
    channel,
    source
  });
  const titles = await readTitles(db, workspace, [input.entity_id], reaches);
  const segment: TranslationSegment = {
    key: 'value',
    entity_id: input.entity_id,
    attribute: attribute.code,
    catalog: input.catalog,
    channel: input.channel,
    type: attribute.type as 'text' | 'rich_text',
    max_length: (attribute.config as { max_length?: number }).max_length ?? null,
    source,
    context: {
      title: titles.get(input.entity_id) ?? input.entity_id,
      attribute_label: attribute.label
    },
    ...(glossary.length === 0 ? {} : { glossary }),
    ...(memory.length === 0
      ? {}
      : {
          memory: memory.map(({ score, entry }) => ({
            source: entry.source_text,
            target: entry.target_text,
            score
          }))
        })
  };

  try {
    const service = await loadExternalTranslationService(
      db,
      external,
      workspace,
      input.service,
      undefined
    );
    const result = await service.translate(
      { source_locale: locale.fallback_code, target_locale: locale.code, segments: [segment] },
      AbortSignal.timeout(SUGGEST_TIMEOUT_MS)
    );
    const translation = result.translations[0];
    if (!translation) {
      throw badRequest(result.errors.get(segment.key) ?? 'The service did not translate the value');
    }
    return {
      value: translation.value as string,
      service_label: service.label,
      details: translation.details ?? null
    };
  } catch (error) {
    if (error instanceof ORPCError) throw error;
    // The administrator sees why in the message: a limit, a refused host, an invalid result
    throw new ORPCError('BAD_GATEWAY', {
      message: `The service could not translate the value: ${
        error instanceof PermanentJobError || error instanceof Error ? error.message : String(error)
      }`
    });
  }
};
