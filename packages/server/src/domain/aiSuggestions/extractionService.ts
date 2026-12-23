import type { ExternalConnectorEnv } from '../externalConnectors/externalConnector';
import { randomUUID } from 'node:crypto';
import { AI_EXTRACT_MAX_FILES, type AiFileResult } from '@hyllahq/api-types/aiContract';
import { AttributeValueError } from '@hyllahq/api-types/attributeTypes/definition';
import { aiSource } from '@hyllahq/api-types/attributeOwnership';
import type { Access } from '@hyllahq/api-types/permissions';
import type { DatabaseAdapter } from '../../db/database';
import type { FileStorage } from '../../storage/fileStorage';
import { createLogger } from '../../utils/logger';
import type { AvailableProvider } from '../ai/aiProviders';
import { PdfInputUnsupportedError } from '../ai/aiModel';
import type { AiProposalDb } from '../ai/db/aiDatabase';
import {
  type FileContent,
  isReadableType,
  readFileContent,
  UnreadableFileError
} from '../ai/fileContent';
import type { Extraction } from '../ai/llmExtractor';
import { isSupported } from '../ai/llmProvider';
import { listEntityAssets } from '../assets/assetLinkService';
import { LOCALE_FILE_SCOPE } from '../assets/assetLocaleFiles';
import { ASSET_SCOPE } from '../assets/assetService';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import {
  familyAttributeIds,
  OwnershipError,
  parseForAttribute,
  readValues,
  requireWritable,
  ValueError,
  type WriteContext
} from '../values/valueService';
import { toApi } from '../values/valuesOrpc';
import { groupsByAttribute, rightOnRecord, viewableValues } from '../workspace/recordAccess';
import { shownValue } from './suggestedValue';
import { mainLocale, storeProposal } from './suggestionService';

const logger = createLogger('ai');

export type ExtractionOptions = {
  /** Where localizable values are written; the main locale when null */
  locale: string | null;
  /** Null for every attribute the record has */
  attributeIds: readonly string[] | null;
  missingOnly: boolean;
  instructions: string | null;
  /** The rights of the user asking, which bound what is read and written */
  access: Access;
  storage: FileStorage;
  timeoutMs: number;
  signal?: AbortSignal;
  /** Reaches the DAMs of bundles, for files linked from one */
  external?: ExternalConnectorEnv | undefined;
};

/** The images and documents the record has, documents first. */
const filesOf = async (db: DatabaseAdapter, workspaceId: string, entityId: string) => {
  const linked = (await listEntityAssets(db, workspaceId, entityId, []))
    .filter(link => link.effective && isReadableType(link.asset.content_type))
    .map(link => link.asset);
  const unique = [...new Map(linked.map(asset => [asset.id, asset])).values()];
  return unique
    .toSorted((a, b) => Number(b.kind === 'document') - Number(a.kind === 'document'))
    .slice(0, AI_EXTRACT_MAX_FILES);
};

/** The attributes of the record a value may be proposed for, each with the locale it is for. */
const targetsOf = async (
  db: DatabaseAdapter,
  workspaceId: string,
  entity: EntityDb,
  locale: string,
  shown: Awaited<ReturnType<typeof readValues>>,
  readable: (attributeId: string, locale: string) => boolean,
  { attributeIds, missingOnly, access }: ExtractionOptions,
  source: ReturnType<typeof aiSource>
) => {
  const [attributes, inFamily, groups] = await Promise.all([
    db.attributes.listAttributes(workspaceId, false),
    familyAttributeIds(db, workspaceId, entity.id),
    groupsByAttribute(db, workspaceId)
  ]);
  const targets: { attribute: AttributeDb; locale: string }[] = [];
  for (const attribute of attributes) {
    if (!inFamily.has(attribute.id) || !isSupported(attribute.type)) continue;
    if (attributeIds && !attributeIds.includes(attribute.id)) continue;
    const level = attribute.localizable ? locale : '';
    if (!readable(attribute.id, level)) continue;
    // A value that falls back from another locale is not one of this locale
    if (
      missingOnly &&
      shown.some(
        value => value.attribute_id === attribute.id && (value.from.locale ?? '') === level
      )
    ) {
      continue;
    }
    const right = await rightOnRecord(db, access, workspaceId, entity.id, 'data.edit', {
      locale: level,
      catalog: '',
      channel: '',
      attributeGroups: groups.get(attribute.id) ?? []
    });
    if (right !== 'allowed') continue;
    try {
      await requireWritable(db, workspaceId, {
        entityId: entity.id,
        attributeId: attribute.id,
        locale: level,
        channel: '',
        source
      });
    } catch (error) {
      // Such as an attribute another level of a variant tree owns, or one AI may not write
      if (error instanceof ValueError || error instanceof OwnershipError) continue;
      throw error;
    }
    targets.push({ attribute, locale: level });
  }
  return targets;
};

/**
 * Reads the files of a record, one request to the provider for each, and prepares proposals to
 * store. Each request asks only for what the files before it did not tell, so that a value always
 * has one source file. The provider is called outside any transaction.
 */
export const askExtraction = async (
  db: DatabaseAdapter,
  context: WriteContext,
  provider: AvailableProvider,
  entity: EntityDb,
  options: ExtractionOptions
): Promise<{ proposals: AiProposalDb[]; files: AiFileResult[] }> => {
  const { workspaceId } = context;
  const { extract } = provider;
  if (!extract) throw new ValueError(`The provider '${provider.code}' cannot read files`);
  if (options.locale && !(await db.locales.getLocale(workspaceId, options.locale))?.enabled) {
    throw new ValueError(`Locale '${options.locale}' not found`);
  }
  const locale = options.locale ?? (await mainLocale(db, workspaceId));
  const readable = await viewableValues(db, options.access, workspaceId, entity.id);
  const shown = await readValues(db, workspaceId, entity.id, { locale, channel: '' }, { readable });
  let remaining = await targetsOf(
    db,
    workspaceId,
    entity,
    locale,
    shown,
    readable,
    options,
    aiSource(provider.code)
  );
  const proposals: AiProposalDb[] = [];
  const results: AiFileResult[] = [];
  if (remaining.length === 0) return { proposals, files: results };

  const codes = new Map(
    (await db.attributes.listAttributes(workspaceId, false)).map(a => [a.id, a.code])
  );
  const values = Object.fromEntries(
    shown.flatMap(value => {
      const code = codes.get(value.attribute_id);
      return code === undefined ? [] : [[code, value.value]];
    })
  );

  for (const asset of await filesOf(db, workspaceId, entity.id)) {
    if (remaining.length === 0) break;
    options.signal?.throwIfAborted();
    const result = (status: AiFileResult['status'], error: string | null = null) =>
      results.push({ asset_id: asset.id, name: asset.name, status, error });

    let content: FileContent;
    try {
      // The language version of a document when it has one, else the file itself
      const version =
        asset.kind === 'document' && locale
          ? await db.assets.getLocaleFile(workspaceId, asset.id, 'version', locale)
          : null;
      const file = version ?? (await db.assets.getAsset(workspaceId, asset.id));
      if (!file) continue;
      content = await readFileContent(
        options.storage,
        workspaceId,
        file,
        version ? LOCALE_FILE_SCOPE : ASSET_SCOPE,
        { db, external: options.external }
      );
    } catch (error) {
      if (!(error instanceof UnreadableFileError)) throw error;
      result(error.status, error.message);
      continue;
    }

    const request = {
      attributes: remaining.map(({ attribute }) => ({
        code: attribute.code,
        label: attribute.label,
        description: attribute.description,
        type: attribute.type,
        config: attribute.config
      })),
      values,
      locale: toApi(locale),
      file: { name: asset.name, content },
      instructions: options.instructions
    };
    let extraction: Extraction;
    try {
      const timeout = AbortSignal.timeout(options.timeoutMs);
      extraction = await extract(
        request,
        options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
      );
    } catch (error) {
      if (options.signal?.aborted) throw error;
      if (error instanceof PdfInputUnsupportedError) {
        result('no_text', error.message);
      } else if (content.kind === 'pdf') {
        // Provider errors can contain the document or other request data.
        logger.warn(`Could not extract values from scanned PDF ${asset.id}`);
        result(
          'pdf_failed',
          'The AI provider could not read the scanned PDF. Check its PDF and context limits.'
        );
      } else {
        logger.warn(`Could not extract values from asset ${asset.id}`, error);
        result('failed', 'The model could not read the file');
      }
      continue;
    }
    result('read');

    for (const found of extraction.values) {
      const target = remaining.find(candidate => candidate.attribute.code === found.code);
      if (!target) continue;
      let value: unknown;
      try {
        value = await parseForAttribute(db, workspaceId, target.attribute, found.value);
      } catch (error) {
        // A value the attribute does not take is left out, for a later file to tell
        if (error instanceof AttributeValueError || error instanceof ValueError) continue;
        throw error;
      }
      const address = {
        entityId: entity.id,
        attributeId: target.attribute.id,
        locale: target.locale,
        channel: ''
      };
      proposals.push({
        id: randomUUID(),
        workspace_id: workspaceId,
        entity_id: entity.id,
        attribute_id: target.attribute.id,
        locale: target.locale,
        catalog: '',
        channel: '',
        provider: provider.code,
        model: extraction.model,
        value,
        input: {
          request: { ...request, file: { name: asset.name } },
          sent: extraction.input
        },
        base_value: await shownValue(db, workspaceId, address),
        source_asset_id: asset.id,
        source_name: asset.name,
        source_evidence: found.evidence,
        status: 'proposed',
        requested_by: context.actor ?? null,
        created_at: new Date(),
        decided_by: null,
        decided_at: null
      });
      remaining = remaining.filter(candidate => candidate !== target);
    }
  }
  return { proposals, files: results };
};

/** Reads the files of a record and stores what is proposed for people to review. */
export const extractValues = async (...args: Parameters<typeof askExtraction>) => {
  const { proposals, files } = await askExtraction(...args);
  await args[0].core.transaction(async tx => {
    for (const proposal of proposals) await storeProposal(tx, proposal);
  });
  return { proposals, files };
};
