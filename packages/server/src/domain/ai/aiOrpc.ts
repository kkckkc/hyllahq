import {
  aiContract,
  type AiClassification,
  type AiAltProposal,
  type AiDefaultAltProposal,
  type AiProposal,
  type AiTagProposal,
  AI_ANOMALY_CHECK_DEFAULT_RECORDS,
  AI_CLASSIFY_JOB_TYPE,
  AI_USAGE_DAYS,
  AI_EXTRACT_JOB_TYPE,
  AI_TAG_JOB_TYPE,
  AI_CONTENT_SAMPLE_SIZE,
  AI_GENERATE_CONTENT_JOB_TYPE,
  BUILT_IN_AI_PROVIDER,
  AI_MODEL_PROVIDERS,
  confidenceLevel
} from '@hyllahq/api-types/aiContract';
import { modelLabeller } from '../locales/modelLabels';
import { authorize, localesAnywhere, localesOf } from '@hyllahq/api-types/permissions';
import { implement, ORPCError } from '@orpc/server';
import type { AppDependencies } from '../../app';
import type { AiConfig } from '../../config';
import { type AuthenticatedEvent, auditSourceOf, tokenIdOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createLogger } from '../../utils/logger';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import {
  classificationTree,
  classifyRefusal,
  reviewClassification,
  suggestClassification
} from '../aiSuggestions/classificationService';
import { CONTENT_KINDS, type ContentKind } from '@hyllahq/api-types/channelsContract';
import { contentInstructions, contentValue } from '../aiSuggestions/contentGeneration';
import {
  contentAttribute,
  type ContentState,
  createContentPlanner,
  emptyKinds
} from '../aiSuggestions/contentPlan';
import { recordNames } from '../bulkActions/runRecords';
import { generateContentPayloadSchema } from '../aiSuggestions/generateContentJob';
import { classifyPayloadSchema } from '../aiSuggestions/classifyJob';
import { extractPayloadSchema } from '../aiSuggestions/extractJob';
import { extractValues } from '../aiSuggestions/extractionService';
import { tagPayloadSchema } from '../aiSuggestions/tagJob';
import {
  askAlt,
  reviewAlt,
  reviewDefaultAlt,
  storeAlt,
  storeDefaultAlt
} from '../aiSuggestions/altService';
import { askTags, reviewTag, storeTags } from '../aiSuggestions/tagService';
import { shownValue } from '../aiSuggestions/suggestedValue';
import { orSuggestionHttpError, suggestionHttpError } from '../aiSuggestions/suggestionErrors';
import { mustPropose } from '../changePolicy/changePolicyService';
import { bulkLabelText } from '../bulkActions/bulkLabel';
import { resolveSelection } from '../bulkActions/selection';
import { categoryPaths } from '../categories/categoryTree';
import { enqueueJob } from '../jobs/enqueueJob';
import { english } from '../../i18n/translator';
import { reachAtStart } from '../transfers/runAuthority';
import { describeRun } from '../transfers/transfersOrpc';
import { askValue, reviewProposal, SuggestionStaleError } from '../aiSuggestions/suggestionService';
import { toApi } from '../values/valuesOrpc';
import { readTitles } from '../variants/variantTree';
import {
  groupsByAttribute,
  isViewable,
  recordCatalogs,
  rightOnRecord,
  valueReachesOf,
  viewableLocales,
  viewableValues,
  visibleTo
} from '../workspace/recordAccess';
import { AiConfigError, configToStore } from './aiConfigToStore';
import { askModel, defaultProvider, resolveModelSettings } from './aiModel';
import { availableProviders, type AiDependencies, type AvailableProvider } from './aiProviders';
import type {
  AiClassificationDb,
  AiAltProposalDb,
  AiDefaultAltProposalDb,
  AiConfigDb,
  AiProposalDb,
  AiTagProposalDb
} from './db/aiDatabase';
import type { FileStorage } from '../../storage/fileStorage';

const logger = createLogger('ai');

type Context = AiDependencies & {
  db: AppDependencies['db'];
  event: AuthenticatedEvent;
};

export const aiDependencies = (deps: AppDependencies, storage: FileStorage): AiDependencies => ({
  config: deps.config.ai,
  model: deps.aiModel ?? askModel,
  storage,
  external: { config: deps.config.externalConnectors, encryption: deps.config.ai.encryption }
});

const base = implement(aiContract).$context<Context>().use(enforceAccess);

const badRequest = (message: string) => new ORPCError('BAD_REQUEST', { message });

const orBadRequest = <T>(run: () => T): T => {
  try {
    return run();
  } catch (error) {
    throw error instanceof AiConfigError ? badRequest(error.message) : error;
  }
};

/** The channel, its content settings and the model to generate with, or why that is not possible. */
const contentTarget = async (
  context: Context,
  workspace: string,
  channelCode: string,
  locale: string,
  kinds: readonly ContentKind[] = []
) => {
  const { db } = context;
  await requireWorkspace(db, workspace);
  const channel = found(await db.locales.getChannel(workspace, channelCode), 'Channel not found');
  const generation = channel.content_generation;
  if (!generation || kinds.some(kind => generation[kind] === null)) {
    throw badRequest('Configure the selected content types on the channel first');
  }
  if (
    !channel.locale_codes.includes(locale) ||
    !(await db.locales.getLocale(workspace, locale))?.enabled
  ) {
    throw badRequest('Select an enabled locale of the channel');
  }
  const provider = (await availableProviders(db, workspace, context)).find(
    candidate => candidate.code === BUILT_IN_AI_PROVIDER
  );
  if (!provider) throw badRequest('The AI model is unavailable');
  return { channel, generation, provider };
};

const toApiConfig = (stored: AiConfigDb | null, config: AiConfig) => ({
  enabled: stored?.enabled ?? true,
  provider: stored?.provider ?? defaultProvider(config),
  has_api_key: Boolean(stored?.api_key_enc),
  base_url: stored?.base_url ?? null,
  model: stored?.model ?? null,
  temperature: stored?.temperature ?? null,
  system_prompt: stored?.system_prompt ?? null,
  anomaly_check: stored?.anomaly_check ?? false,
  anomaly_check_max_records: stored?.anomaly_check_max_records ?? AI_ANOMALY_CHECK_DEFAULT_RECORDS,
  can_store_keys: config.encryption !== undefined,
  installation_providers: AI_MODEL_PROVIDERS.filter(provider => config[provider] !== undefined),
  available: resolveModelSettings(stored, config) !== null
});

const toApiProposals = async (
  context: Context,
  workspace: string,
  rows: AiProposalDb[]
): Promise<AiProposal[]> => {
  const { db } = context;
  const access = context.event.context.access!;
  const ids = [...new Set(rows.map(row => row.entity_id))];
  const nameOf = await modelLabeller(db, workspace, context.event);
  const reaches = await valueReachesOf(db, access, workspace, ids);
  const [titles, entities, attributes, groups] = await Promise.all([
    readTitles(db, workspace, ids, reaches),
    Promise.all(ids.map(id => db.entities.getEntity(workspace, id))),
    db.attributes.listAttributes(workspace, true),
    groupsByAttribute(db, workspace)
  ]);
  const typeOf = new Map(
    entities.flatMap(entity => (entity ? [[entity.id, entity.entity_type_id] as const] : []))
  );
  const attributeById = new Map(attributes.map(attribute => [attribute.id, attribute]));
  const names = new Map<string, string>();
  const person = async (id: string | null) => {
    if (id === null) return null;
    if (!names.has(id)) names.set(id, (await db.auth.getUser(id))?.display_name ?? id);
    return { id, name: names.get(id)! };
  };

  const result: AiProposal[] = [];
  for (const row of rows) {
    const attribute = attributeById.get(row.attribute_id)!;
    const address = {
      entityId: row.entity_id,
      attributeId: row.attribute_id,
      locale: row.locale,
      catalog: row.catalog,
      channel: row.channel
    };
    const open = row.status === 'proposed';
    const canReview =
      open &&
      (await rightOnRecord(db, access, workspace, row.entity_id, 'data.edit', {
        locale: row.locale,
        catalog: row.catalog,
        channel: row.channel,
        attributeGroups: groups.get(row.attribute_id) ?? []
      })) === 'allowed';
    result.push({
      id: row.id,
      entity: {
        id: row.entity_id,
        entity_type_id: typeOf.get(row.entity_id) ?? '',
        title: titles.get(row.entity_id) ?? row.entity_id
      },
      attribute: {
        id: attribute.id,
        code: attribute.code,
        label: nameOf(attribute),
        type: attribute.type
      },
      locale: toApi(row.locale),
      catalog: toApi(row.catalog),
      channel: toApi(row.channel),
      provider: row.provider,
      model: row.model,
      value: row.value,
      input: row.input,
      source:
        row.source_asset_id === null
          ? null
          : {
              asset_id: row.source_asset_id,
              name: row.source_name ?? '',
              evidence: row.source_evidence
            },
      status: row.status,
      current_value: await shownValue(db, workspace, address, reaches(row.entity_id)),
      stale:
        open &&
        JSON.stringify(await shownValue(db, workspace, address)) !== JSON.stringify(row.base_value),
      can_review: canReview,
      must_propose: mustPropose(access, groups.get(row.attribute_id)),
      requested_by: await person(row.requested_by),
      created_at: row.created_at.toISOString(),
      decided_by: await person(row.decided_by),
      decided_at: row.decided_at?.toISOString() ?? null
    });
  }
  return result;
};

/** Whether the caller may read the value a proposal is about. */
const isReadable = async (context: Context, workspace: string, rows: AiProposalDb[]) => {
  const reaches = await valueReachesOf(
    context.db,
    context.event.context.access!,
    workspace,
    rows.map(row => row.entity_id)
  );
  return (row: AiProposalDb) => reaches(row.entity_id)(row.attribute_id, row.locale);
};

const toApiClassifications = async (
  context: Context,
  workspace: string,
  rows: AiClassificationDb[]
): Promise<AiClassification[]> => {
  const { db } = context;
  const access = context.event.context.access!;
  const ids = [...new Set(rows.map(row => row.entity_id))];
  const nameOf = await modelLabeller(db, workspace, context.event);
  const reaches = await valueReachesOf(db, access, workspace, ids);
  const [titles, entities, trees, families] = await Promise.all([
    readTitles(db, workspace, ids, reaches),
    db.entities.getEntities(workspace, ids),
    db.categories.listTrees(workspace),
    db.entities.listFamilies(workspace)
  ]);
  const entityById = new Map(entities.map(entity => [entity.id, entity]));
  const treeByCode = new Map(trees.map(tree => [tree.code, tree]));
  const familyById = new Map(families.map(family => [family.id, family]));
  const categories = new Map<string, Awaited<ReturnType<typeof db.categories.listCategories>>>();
  const pathsOf = async (treeCode: string) => {
    if (!categories.has(treeCode)) {
      categories.set(treeCode, await db.categories.listCategories(workspace, treeCode));
    }
    const list = categories.get(treeCode)!;
    return { list, paths: categoryPaths(list) };
  };
  const placed = new Map<string, Set<string>>();
  for (const id of ids) {
    placed.set(id, new Set((await db.categories.listForEntity(workspace, id)).map(c => c.id)));
  }
  const names = new Map<string, string>();
  const person = async (id: string | null) => {
    if (id === null) return null;
    if (!names.has(id)) names.set(id, (await db.auth.getUser(id))?.display_name ?? id);
    return { id, name: names.get(id)! };
  };
  const rights = new Map<string, boolean>();
  const canEdit = async (entityId: string) => {
    if (!rights.has(entityId)) {
      rights.set(
        entityId,
        (await rightOnRecord(db, access, workspace, entityId, 'data.edit')) === 'allowed'
      );
    }
    return rights.get(entityId)!;
  };

  const result: AiClassification[] = [];
  for (const row of rows) {
    const entity = entityById.get(row.entity_id);
    let target: AiClassification['target'];
    if (row.kind === 'category') {
      const { list, paths } = await pathsOf(row.tree_code);
      const category = list.find(candidate => candidate.id === row.category_id);
      target = {
        id: row.category_id!,
        code: category?.code ?? row.category_id!,
        label: category?.label ?? row.category_id!,
        path: paths.get(row.category_id!) ?? []
      };
    } else {
      const family = familyById.get(row.family_id!);
      const label = family ? nameOf(family) : row.family_id!;
      target = {
        id: row.family_id!,
        code: family?.code ?? row.family_id!,
        label,
        path: [label]
      };
    }
    const currentFamily = entity ? familyById.get(entity.family_id) : undefined;
    const open = row.status === 'proposed';
    const tree = row.kind === 'category' ? treeByCode.get(row.tree_code) : undefined;
    result.push({
      id: row.id,
      entity: {
        id: row.entity_id,
        entity_type_id: entity?.entity_type_id ?? '',
        title: titles.get(row.entity_id) ?? row.entity_id
      },
      kind: row.kind,
      tree:
        row.kind === 'category'
          ? { code: row.tree_code, label: tree?.label ?? row.tree_code }
          : null,
      target,
      current: {
        family: currentFamily ? { id: currentFamily.id, label: currentFamily.label } : null,
        in_category:
          row.kind === 'category' && (placed.get(row.entity_id)?.has(row.category_id!) ?? false)
      },
      confidence: row.confidence,
      confidence_level: confidenceLevel(row.confidence),
      reason: row.reason,
      provider: row.provider,
      model: row.model,
      input: row.input,
      status: row.status,
      stale:
        open &&
        row.kind === 'family' &&
        entity !== undefined &&
        entity.family_id !== row.base_family,
      can_review: open && (await canEdit(row.entity_id)),
      requested_by: await person(row.requested_by),
      created_at: row.created_at.toISOString(),
      decided_by: await person(row.decided_by),
      decided_at: row.decided_at?.toISOString() ?? null
    });
  }
  return result;
};

const toApiTagProposals = async (
  context: Context,
  workspace: string,
  rows: AiTagProposalDb[]
): Promise<AiTagProposal[]> => {
  const { db } = context;
  const canEdit = authorize(context.event.context.access!, 'data.edit');
  const assets = new Map<string, Awaited<ReturnType<typeof db.assets.getAsset>>>();
  const names = new Map<string, string>();
  const person = async (id: string | null) => {
    if (id === null) return null;
    if (!names.has(id)) names.set(id, (await db.auth.getUser(id))?.display_name ?? id);
    return { id, name: names.get(id)! };
  };
  const result: AiTagProposal[] = [];
  for (const row of rows) {
    if (!assets.has(row.asset_id)) {
      assets.set(row.asset_id, await db.assets.getAsset(workspace, row.asset_id));
    }
    const asset = assets.get(row.asset_id);
    if (!asset) continue;
    result.push({
      id: row.id,
      asset: { id: asset.id, name: asset.name, has_thumbnail: asset.has_thumbnail },
      tag: row.tag,
      provider: row.provider,
      model: row.model,
      input: row.input,
      status: row.status,
      can_review: row.status === 'proposed' && canEdit,
      requested_by: await person(row.requested_by),
      created_at: row.created_at.toISOString(),
      decided_by: await person(row.decided_by),
      decided_at: row.decided_at?.toISOString() ?? null
    });
  }
  return result;
};

const toApiAltProposals = async (
  context: Context,
  workspace: string,
  entityId: string,
  rows: AiAltProposalDb[]
): Promise<AiAltProposal[]> => {
  const { db } = context;
  const access = context.event.context.access!;
  const viewable = await viewableLocales(db, access, workspace, entityId);
  const editable = authorize(access, 'data.edit')
    ? 'all'
    : localesOf(access, 'data.edit', {
        catalogs: (await recordCatalogs(db, workspace, entityId)) ?? []
      });
  const names = new Map<string, string>();
  const person = async (id: string | null) => {
    if (id === null) return null;
    if (!names.has(id)) names.set(id, (await db.auth.getUser(id))?.display_name ?? id);
    return { id, name: names.get(id)! };
  };
  const result: AiAltProposal[] = [];
  for (const row of rows) {
    if (!isViewable(viewable, row.locale)) continue;
    result.push({
      id: row.id,
      link: row.link_id,
      locale: row.locale,
      text: row.text,
      provider: row.provider,
      model: row.model,
      input: row.input,
      status: row.status,
      can_review: row.status === 'proposed' && isViewable(editable, row.locale),
      requested_by: await person(row.requested_by),
      created_at: row.created_at.toISOString()
    });
  }
  return result;
};

const toApiDefaultAltProposals = async (
  context: Context,
  rows: AiDefaultAltProposalDb[]
): Promise<AiDefaultAltProposal[]> => {
  const access = context.event.context.access!;
  const viewable = localesAnywhere(access, 'data.view');
  const editable = localesAnywhere(access, 'data.edit');
  return Promise.all(
    rows
      .filter(row => isViewable(viewable, row.locale))
      .map(async row => ({
        id: row.id,
        asset_id: row.asset_id,
        locale: row.locale,
        text: row.text,
        provider: row.provider,
        model: row.model,
        input: row.input,
        status: row.status,
        can_review: row.status === 'proposed' && isViewable(editable, row.locale),
        requested_by:
          row.requested_by === null
            ? null
            : {
                id: row.requested_by,
                name:
                  (await context.db.auth.getUser(row.requested_by))?.display_name ??
                  row.requested_by
              },
        created_at: row.created_at.toISOString()
      }))
  );
};

/**
 * Refuses a locale the caller may not edit default alt text in. The rule of these procedures names
 * no record, so the locale is not checked before this.
 */
const requireEditableDefaultAlt = (context: Context, locale: string) => {
  if (!isViewable(localesAnywhere(context.event.context.access!, 'data.edit'), locale)) {
    throw new ORPCError('FORBIDDEN', { message: `You may not edit locale '${locale}'` });
  }
};

/** The link of the record itself, which is the only one whose alt text it can change. */
const requireOwnLink = async (db: Context['db'], workspace: string, id: string, link: string) => {
  const row = await db.assetLinks.getLink(workspace, link);
  if (row === null || row.entity_id !== id) {
    throw new ORPCError('NOT_FOUND', { message: 'Asset link not found' });
  }
  return row;
};

/** The built-in provider, which is the one that reads files. */
const fileProvider = async (context: Context, workspace: string) => {
  const provider = (await availableProviders(context.db, workspace, context)).find(
    candidate => candidate.code === BUILT_IN_AI_PROVIDER
  );
  if (!provider) throw badRequest('The AI model is unavailable');
  return provider;
};

/** The provider to classify with: the one asked for, else the first that can. */
const classifyingProvider = async (
  context: Context,
  workspace: string,
  code: string | undefined
): Promise<AvailableProvider> => {
  const providers = await availableProviders(context.db, workspace, context);
  if (code !== undefined) {
    const provider = found(
      providers.find(candidate => candidate.code === code) ?? null,
      'AI provider not found'
    );
    if (!provider.classify) throw badRequest(`The provider '${code}' cannot classify records`);
    return provider;
  }
  const provider = providers.find(candidate => candidate.classify !== undefined);
  if (!provider) throw badRequest('No AI provider that can classify records is set up');
  return provider;
};

/** The records the caller can see, of those the proposals are about. */
const visibleEntities = async (context: Context, workspace: string, ids: string[]) => {
  const entities = await context.db.entities.getEntities(workspace, [...new Set(ids)]);
  const visible = await visibleTo(context.db, context.event.context.access!, entities);
  return new Set(visible.map(entity => entity.id));
};

const cursorOf = (row: { created_at: Date; id: string }) =>
  `${row.created_at.toISOString()}|${row.id}`;

const parseCursor = (cursor: string) => {
  const [at = '', id = ''] = cursor.split('|');
  const createdAt = new Date(at);
  if (Number.isNaN(createdAt.getTime())) throw badRequest('The cursor is not valid');
  return { created_at: createdAt, id };
};

const ai = base.ai;

const router = base.router({
  ai: {
    usage: ai.usage.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const since = new Date(Date.now() - AI_USAGE_DAYS * 24 * 60 * 60 * 1000);
      return (await context.db.aiUsage.usageTotals(input.workspace, since)).map(total => ({
        provider: total.provider,
        operation: total.operation,
        calls: total.calls,
        input_tokens: total.input_tokens,
        output_tokens: total.output_tokens,
        cost:
          total.cost_micros !== null && total.currency !== null
            ? { amount: total.cost_micros / 1_000_000, currency: total.currency }
            : null
      }));
    }),

    getConfig: ai.getConfig.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return toApiConfig(await context.db.ai.getConfig(input.workspace), context.config);
    }),

    updateConfig: ai.updateConfig.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const { workspace, ...settings } = input;
      const stored = await context.db.ai.getConfig(workspace);
      const next = orBadRequest(() => configToStore(workspace, stored, settings, context.config));
      await context.db.ai.saveConfig(next);
      return toApiConfig(next, context.config);
    }),

    status: ai.status.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const providers = await availableProviders(context.db, input.workspace, context);
      return {
        providers: providers.map(
          ({ code, label, types, classify, extract, describe, proposeModel }) => ({
            code,
            label,
            types: types === null ? null : [...types],
            classifies: classify !== undefined,
            extracts: extract !== undefined,
            describes: describe !== undefined,
            models: proposeModel !== undefined
          })
        )
      };
    }),

    listProposals: ai.listProposals.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const { workspace, cursor, limit, status, entity_id, attribute_id } = input;
      const kept: AiProposalDb[] = [];
      let before = cursor === undefined ? undefined : parseCursor(cursor);
      let next: string | null = null;
      // What the caller cannot read is left out, so a page may take several reads
      while (kept.length < limit) {
        const rows = await context.db.ai.listProposals(workspace, {
          status,
          entity_id,
          attribute_id,
          before,
          limit
        });
        const readable = await isReadable(context, workspace, rows);
        for (const [index, row] of rows.entries()) {
          if (!readable(row)) continue;
          kept.push(row);
          if (kept.length === limit) {
            if (index < rows.length - 1 || rows.length === limit) next = cursorOf(row);
            break;
          }
        }
        if (rows.length < limit) break;
        const last = rows.at(-1)!;
        before = { created_at: last.created_at, id: last.id };
      }
      return { items: await toApiProposals(context, workspace, kept), next_cursor: next };
    }),

    reviewProposals: ai.reviewProposals.handler(async ({ input, context }) => {
      const { workspace, ids, decision, overwrite_stale: overwriteStale } = input;
      await requireWorkspace(context.db, workspace);
      const access = context.event.context.access!;
      const groups = await groupsByAttribute(context.db, workspace);
      const writer = {
        workspaceId: workspace,
        actor: context.event.context.user.id,
        token: tokenIdOf(context.event),
        changeSource: auditSourceOf(context.event)
      };
      const results = [];
      // One at a time: each is its own change, and one that fails leaves the others be
      for (const id of new Set(ids)) {
        const failed = (error: string, stale = false) => ({
          id,
          status: 'failed' as const,
          stale,
          error
        });
        const row = await context.db.ai.getProposal(workspace, id);
        const right = row
          ? await rightOnRecord(context.db, access, workspace, row.entity_id, 'data.edit', {
              locale: row.locale,
              catalog: row.catalog,
              channel: row.channel,
              attributeGroups: groups.get(row.attribute_id) ?? []
            })
          : 'missing';
        if (!row || right !== 'allowed') {
          const readable = row && (await isReadable(context, workspace, [row]))(row);
          results.push(
            failed(
              readable ? 'You do not have access to change this value' : 'Suggestion not found'
            )
          );
          continue;
        }
        try {
          const { changeRequestId } = await reviewProposal(
            context.db,
            writer,
            access,
            id,
            decision,
            { overwriteStale }
          );
          results.push({
            id,
            status:
              changeRequestId !== null
                ? ('proposed' as const)
                : decision === 'accept'
                  ? ('accepted' as const)
                  : ('rejected' as const),
            stale: false,
            error: null,
            change_request_id: changeRequestId
          });
        } catch (error) {
          const answer = suggestionHttpError(error);
          if (answer instanceof ORPCError) {
            results.push(failed(answer.message, error instanceof SuggestionStaleError));
          } else {
            logger.error('Could not review a suggestion', error);
            results.push(failed('The suggestion could not be reviewed'));
          }
        }
      }
      return { results };
    }),

    generateContent: ai.generateContent.handler(async ({ input, context }) => {
      const { workspace, channel, locale, instructions, missing_only, fill } = input;
      const kinds = [...new Set(input.kinds)];
      const target = await contentTarget(context, workspace, channel, locale, kinds);
      const access = context.event.context.access!;
      let ids = await resolveSelection(context.db, access, workspace, input.selection);
      if (fill) {
        const planner = await createContentPlanner(context.db, access, workspace, {
          ...target,
          locale,
          kinds,
          keepFallbacks: fill.keep_fallbacks
        });
        ids = (await planner.plan(ids))
          .filter(plan => emptyKinds(plan, kinds).length > 0)
          .map(plan => plan.entityId);
        if (ids.length === 0) throw badRequest('There are no empty values to fill');
      }
      const labelParts = { action: { type: 'ai_generate_content' as const }, records: ids.length };
      const run = await enqueueJob(
        context.db,
        {
          type: AI_GENERATE_CONTENT_JOB_TYPE,
          payloadSchema: generateContentPayloadSchema,
          maxAttempts: 2
        },
        {
          ids,
          channel,
          locale,
          kinds,
          instructions,
          missing_only,
          fill,
          generation: target.generation,
          label: bulkLabelText(labelParts, english),
          labelParts,
          reach: reachAtStart(access, 'bulk'),
          token_grant: null,
          token_id: tokenIdOf(context.event)
        },
        { workspaceId: workspace, createdBy: context.event.context.user.id }
      );
      return describeRun(context, run);
    }),

    countContent: ai.countContent.handler(async ({ input, context }) => {
      const { workspace, channel, locale } = input;
      const target = await contentTarget(context, workspace, channel, locale);
      const kinds = CONTENT_KINDS.filter(kind => target.generation[kind] !== null);
      const access = context.event.context.access!;
      const ids = await resolveSelection(context.db, access, workspace, input.selection);
      const planner = await createContentPlanner(context.db, access, workspace, {
        ...target,
        locale,
        kinds,
        keepFallbacks: input.keep_fallbacks
      });
      const plans = await planner.plan(ids);
      const attributes = await context.db.attributes.listAttributes(workspace, false);
      return {
        items: kinds.flatMap(kind => {
          const attribute = contentAttribute(attributes, target.generation, kind);
          if (!attribute) return [];
          const count = (state: ContentState) =>
            plans.filter(plan => plan.states[kind] === state).length;
          return {
            kind,
            attribute_id: attribute.id,
            empty: count('empty'),
            awaiting_review: count('awaiting_review'),
            unavailable: count('unavailable')
          };
        })
      };
    }),

    sampleContent: ai.sampleContent.handler(async ({ input, context }) => {
      const { workspace, channel, locale, offset } = input;
      const { db } = context;
      const kinds = [...new Set(input.kinds)];
      const { provider, ...target } = await contentTarget(
        context,
        workspace,
        channel,
        locale,
        kinds
      );
      const access = context.event.context.access!;
      const ids = await resolveSelection(db, access, workspace, input.selection);
      const planner = await createContentPlanner(db, access, workspace, {
        ...target,
        locale,
        kinds,
        keepFallbacks: input.keep_fallbacks
      });
      const plans = (await planner.plan(ids)).filter(plan => emptyKinds(plan, kinds).length > 0);
      const size = Math.min(AI_CONTENT_SAMPLE_SIZE, plans.length);
      const round = Math.floor(offset / AI_CONTENT_SAMPLE_SIZE);
      const picked = Array.from({ length: size }, (_, index) => {
        const plan = plans[(offset + index) % plans.length]!;
        const empty = emptyKinds(plan, kinds);
        // Another kind for each row, and for a record that comes back in a later sample
        return { plan, kind: empty[(index + round) % empty.length]! };
      });
      const sampled = picked.map(({ plan }) => plan.entityId);
      const [attributes, nameOf, reaches] = await Promise.all([
        db.attributes.listAttributes(workspace, false),
        recordNames(db, access, workspace, sampled),
        valueReachesOf(db, access, workspace, sampled)
      ]);
      const items = await Promise.all(
        picked.map(async ({ plan, kind }) => {
          const attribute = contentAttribute(attributes, target.generation, kind)!;
          const row = {
            entity_id: plan.entityId,
            title: nameOf(plan.entityId),
            kind,
            attribute_id: attribute.id,
            before: plan.shown[kind] ?? null
          };
          try {
            const { value } = await askValue(
              db,
              { workspaceId: workspace, actor: context.event.context.user.id },
              provider,
              attribute,
              { entityId: plan.entityId, attributeId: attribute.id, locale, channel },
              {
                instructions: contentInstructions(target.generation, kind, null),
                readable: reaches(plan.entityId),
                timeoutMs: context.config.timeoutMs,
                transform: raw =>
                  contentValue(target.generation, kind, raw, attribute.type === 'rich_text')
              }
            );
            return { ...row, value, error: null };
          } catch (error) {
            const answer = suggestionHttpError(error);
            if (!(answer instanceof ORPCError)) throw error;
            return { ...row, value: null, error: answer.message };
          }
        })
      );
      return { items, next_offset: offset + AI_CONTENT_SAMPLE_SIZE };
    }),

    classify: ai.classify.handler(async ({ input, context }) => {
      const { workspace } = input;
      await requireWorkspace(context.db, workspace);
      const entity = found(
        await context.db.entities.getEntity(workspace, input.id),
        'Entity not found'
      );
      const provider = await classifyingProvider(context, workspace, input.provider);
      const readable = await viewableValues(
        context.db,
        context.event.context.access!,
        workspace,
        entity.id
      );
      const rows = await orSuggestionHttpError(
        suggestClassification(
          context.db,
          { workspaceId: workspace, actor: context.event.context.user.id },
          provider,
          entity,
          {
            kinds: input.kinds,
            tree: input.tree,
            instructions: input.instructions?.trim() || null,
            readable,
            timeoutMs: context.config.timeoutMs
          }
        )
      );
      return { items: await toApiClassifications(context, workspace, rows) };
    }),

    classifyMany: ai.classifyMany.handler(async ({ input, context }) => {
      const { workspace } = input;
      await requireWorkspace(context.db, workspace);
      const provider = await classifyingProvider(context, workspace, input.provider);
      if (input.kinds.includes('category')) {
        // Checked once here rather than failing every record of the run
        await orSuggestionHttpError(classificationTree(context.db, workspace, input.tree));
      }
      const access = context.event.context.access!;
      const selected = await resolveSelection(context.db, access, workspace, input.selection);
      const entities = await context.db.entities.getEntities(workspace, selected);
      const categorizable = new Set(
        (await context.db.entities.listEntityTypes(workspace)).flatMap(type =>
          type.can_be_categorized ? [type.id] : []
        )
      );
      const ids = entities
        .filter(
          entity =>
            classifyRefusal(entity, input.kinds) === null &&
            (!input.kinds.includes('category') || categorizable.has(entity.entity_type_id))
        )
        .map(entity => entity.id);
      if (ids.length === 0) {
        throw badRequest('None of the selected records can be classified');
      }
      const labelParts = { action: { type: 'ai_classify' as const }, records: ids.length };
      const run = await enqueueJob(
        context.db,
        { type: AI_CLASSIFY_JOB_TYPE, payloadSchema: classifyPayloadSchema, maxAttempts: 2 },
        {
          ids,
          kinds: input.kinds,
          tree: input.tree ?? null,
          provider: provider.code,
          instructions: input.instructions?.trim() || null,
          label: bulkLabelText(labelParts, english),
          labelParts,
          reach: reachAtStart(access, 'bulk'),
          token_grant: null,
          token_id: tokenIdOf(context.event)
        },
        { workspaceId: workspace, createdBy: context.event.context.user.id }
      );
      return describeRun(context, run);
    }),

    listClassifications: ai.listClassifications.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const { workspace, cursor, limit, status, entity_id, kind, min_confidence } = input;
      const kept: AiClassificationDb[] = [];
      let before = cursor === undefined ? undefined : parseCursor(cursor);
      let next: string | null = null;
      // What the caller cannot see is left out, so a page may take several reads
      while (kept.length < limit) {
        const rows = await context.db.ai.listClassifications(workspace, {
          status,
          entity_id,
          kind,
          min_confidence,
          before,
          limit
        });
        const visible = await visibleEntities(
          context,
          workspace,
          rows.map(row => row.entity_id)
        );
        for (const [index, row] of rows.entries()) {
          if (!visible.has(row.entity_id)) continue;
          kept.push(row);
          if (kept.length === limit) {
            if (index < rows.length - 1 || rows.length === limit) next = cursorOf(row);
            break;
          }
        }
        if (rows.length < limit) break;
        const last = rows.at(-1)!;
        before = { created_at: last.created_at, id: last.id };
      }
      return { items: await toApiClassifications(context, workspace, kept), next_cursor: next };
    }),

    reviewClassifications: ai.reviewClassifications.handler(async ({ input, context }) => {
      const { workspace, ids, decision, overwrite_stale: overwriteStale } = input;
      await requireWorkspace(context.db, workspace);
      const access = context.event.context.access!;
      const reviewer = {
        workspaceId: workspace,
        actor: context.event.context.user.id,
        token: tokenIdOf(context.event)
      };
      const results = [];
      // One at a time: each is its own change, and one that fails leaves the others be
      for (const id of new Set(ids)) {
        const failed = (error: string, stale = false) => ({
          id,
          status: 'failed' as const,
          stale,
          error
        });
        const row = await context.db.ai.getClassification(workspace, id);
        const right = row
          ? await rightOnRecord(context.db, access, workspace, row.entity_id, 'data.edit')
          : 'missing';
        if (!row || right !== 'allowed') {
          const visible =
            row !== null &&
            (await visibleEntities(context, workspace, [row.entity_id])).has(row.entity_id);
          results.push(
            failed(
              visible ? 'You do not have access to change this record' : 'Suggestion not found'
            )
          );
          continue;
        }
        try {
          await reviewClassification(context.db, reviewer, id, decision, { overwriteStale });
          results.push({
            id,
            status: decision === 'accept' ? ('accepted' as const) : ('rejected' as const),
            stale: false,
            error: null
          });
        } catch (error) {
          const answer = suggestionHttpError(error);
          if (answer instanceof ORPCError) {
            results.push(failed(answer.message, error instanceof SuggestionStaleError));
          } else {
            logger.error('Could not review a classification', error);
            results.push(failed('The suggestion could not be reviewed'));
          }
        }
      }
      return { results };
    }),

    extract: ai.extract.handler(async ({ input, context }) => {
      const { workspace } = input;
      await requireWorkspace(context.db, workspace);
      const entity = found(
        await context.db.entities.getEntity(workspace, input.id),
        'Entity not found'
      );
      const provider = await fileProvider(context, workspace);
      const { proposals, files } = await orSuggestionHttpError(
        extractValues(
          context.db,
          { workspaceId: workspace, actor: context.event.context.user.id },
          provider,
          entity,
          {
            locale: input.locale ?? null,
            attributeIds: input.attribute_ids ?? null,
            missingOnly: input.missing_only,
            instructions: input.instructions?.trim() || null,
            access: context.event.context.access!,
            storage: context.storage,
            timeoutMs: context.config.timeoutMs,
            external: context.external
          }
        )
      );
      return { items: await toApiProposals(context, workspace, proposals), files };
    }),

    extractMany: ai.extractMany.handler(async ({ input, context }) => {
      const { workspace } = input;
      await requireWorkspace(context.db, workspace);
      await fileProvider(context, workspace);
      if (input.locale && !(await context.db.locales.getLocale(workspace, input.locale))?.enabled) {
        throw badRequest(`Locale '${input.locale}' not found`);
      }
      const access = context.event.context.access!;
      const ids = await resolveSelection(context.db, access, workspace, input.selection);
      const labelParts = { action: { type: 'ai_extract' as const }, records: ids.length };
      const run = await enqueueJob(
        context.db,
        { type: AI_EXTRACT_JOB_TYPE, payloadSchema: extractPayloadSchema, maxAttempts: 2 },
        {
          ids,
          locale: input.locale ?? null,
          attribute_ids: input.attribute_ids ?? null,
          missing_only: input.missing_only,
          instructions: input.instructions?.trim() || null,
          label: bulkLabelText(labelParts, english),
          labelParts,
          reach: reachAtStart(access, 'bulk'),
          token_grant: null,
          token_id: tokenIdOf(context.event)
        },
        { workspaceId: workspace, createdBy: context.event.context.user.id }
      );
      return describeRun(context, run);
    }),

    suggestTags: ai.suggestTags.handler(async ({ input, context }) => {
      const { workspace, id } = input;
      await requireWorkspace(context.db, workspace);
      const asset = found(await context.db.assets.getAsset(workspace, id), 'Asset not found');
      const provider = await fileProvider(context, workspace);
      const writer = { workspaceId: workspace, actor: context.event.context.user.id };
      const rows = await orSuggestionHttpError(
        askTags(context.db, writer, provider, asset, {
          storage: context.storage,
          timeoutMs: context.config.timeoutMs,
          external: context.external
        })
      );
      await orSuggestionHttpError(
        context.db.core.transaction(tx => storeTags(tx, writer, id, provider.code, rows))
      );
      return { items: await toApiTagProposals(context, workspace, rows) };
    }),

    suggestAlt: ai.suggestAlt.handler(async ({ input, context }) => {
      const { workspace, id, link: linkId, locale: code } = input;
      await requireWorkspace(context.db, workspace);
      const { db, event } = context;
      const link = await requireOwnLink(db, workspace, id, linkId);
      const asset = found(await db.assets.getAsset(workspace, link.asset_id), 'Asset not found');
      if (asset.kind !== 'image') throw badRequest('Only an image has alt text');
      const locale = found(await db.locales.getLocale(workspace, code), 'Locale not found');
      if (!locale.enabled) throw badRequest(`Locale '${code}' is not enabled`);
      const provider = await fileProvider(context, workspace);
      if (!provider.describe) throw badRequest('The AI model cannot write alt text');

      // What the model is told is limited to what the caller may read
      const access = event.context.access!;
      const [viewable, reaches, alts] = await Promise.all([
        viewableLocales(db, access, workspace, id),
        valueReachesOf(db, access, workspace, [id]),
        db.assetLinks.listAlt(workspace, [link.id])
      ]);
      const title = (await readTitles(db, workspace, [id], reaches)).get(id) ?? '';
      const existing = Object.fromEntries(
        alts
          .filter(alt => alt.locale !== code && isViewable(viewable, alt.locale))
          .map(alt => [alt.locale, alt.text])
      );

      const writer = { workspaceId: workspace, actor: event.context.user.id };
      const answer = await orSuggestionHttpError(
        askAlt(
          writer,
          provider,
          { asset, record: title, locale: { code, name: locale.label }, existing },
          {
            storage: context.storage,
            timeoutMs: context.config.timeoutMs,
            dam: { db, external: context.external }
          }
        )
      );
      const proposal = { ...answer, link_id: link.id };
      await orSuggestionHttpError(db.core.transaction(tx => storeAlt(tx, writer, proposal)));
      const [item] = await toApiAltProposals(context, workspace, id, [proposal]);
      return item!;
    }),

    listAltProposals: ai.listAltProposals.handler(async ({ input, context }) => {
      const { workspace, id } = input;
      await requireWorkspace(context.db, workspace);
      found(await context.db.entities.getEntity(workspace, id), 'Entity not found');
      const links = await context.db.assetLinks.listLinks(workspace, [id]);
      const rows = await context.db.ai.listOpenAltProposals(
        workspace,
        links.map(link => link.id)
      );
      return { items: await toApiAltProposals(context, workspace, id, rows) };
    }),

    reviewAltProposal: ai.reviewAltProposal.handler(async ({ input, context }) => {
      const { workspace, id, link, locale, proposal, decision, target } = input;
      await requireWorkspace(context.db, workspace);
      await requireOwnLink(context.db, workspace, id, link);
      await orSuggestionHttpError(
        reviewAlt(
          context.db,
          {
            workspaceId: workspace,
            actor: context.event.context.user.id,
            token: tokenIdOf(context.event)
          },
          { link, locale, proposal },
          decision,
          target
        )
      );
      return { ok: true };
    }),

    suggestDefaultAlt: ai.suggestDefaultAlt.handler(async ({ input, context }) => {
      const { workspace, id, locale: code } = input;
      await requireWorkspace(context.db, workspace);
      requireEditableDefaultAlt(context, code);
      const { db, event } = context;
      const asset = found(await db.assets.getAsset(workspace, id), 'Asset not found');
      if (asset.kind !== 'image') throw badRequest('Only an image has alt text');
      const locale = found(await db.locales.getLocale(workspace, code), 'Locale not found');
      if (!locale.enabled) throw badRequest(`Locale '${code}' is not enabled`);
      const provider = await fileProvider(context, workspace);
      if (!provider.describe) throw badRequest('The AI model cannot write alt text');

      // What the model is told is limited to what the caller may read
      const viewable = localesAnywhere(event.context.access!, 'data.view');
      const existing = Object.fromEntries(
        (await db.assets.listDefaultAlt(workspace, [id]))
          .filter(alt => alt.locale !== code && isViewable(viewable, alt.locale))
          .map(alt => [alt.locale, alt.text])
      );
      const writer = { workspaceId: workspace, actor: event.context.user.id };
      const answer = await orSuggestionHttpError(
        askAlt(
          writer,
          provider,
          { asset, locale: { code, name: locale.label }, existing },
          {
            storage: context.storage,
            timeoutMs: context.config.timeoutMs,
            dam: { db, external: context.external }
          }
        )
      );
      const proposal = { ...answer, asset_id: id };
      await orSuggestionHttpError(
        db.core.transaction(tx => storeDefaultAlt(tx, writer, proposal, asset.file_key))
      );
      const [item] = await toApiDefaultAltProposals(context, [proposal]);
      return item!;
    }),

    listDefaultAltProposals: ai.listDefaultAltProposals.handler(async ({ input, context }) => {
      const { workspace, id } = input;
      await requireWorkspace(context.db, workspace);
      found(await context.db.assets.getAsset(workspace, id), 'Asset not found');
      const rows = await context.db.ai.listOpenDefaultAltProposals(workspace, id);
      return { items: await toApiDefaultAltProposals(context, rows) };
    }),

    reviewDefaultAltProposal: ai.reviewDefaultAltProposal.handler(async ({ input, context }) => {
      const { workspace, id, locale, proposal, decision } = input;
      await requireWorkspace(context.db, workspace);
      requireEditableDefaultAlt(context, locale);
      await orSuggestionHttpError(
        reviewDefaultAlt(
          context.db,
          {
            workspaceId: workspace,
            actor: context.event.context.user.id,
            token: tokenIdOf(context.event)
          },
          { asset: id, locale, proposal },
          decision
        )
      );
      return { ok: true };
    }),

    suggestTagsMany: ai.suggestTagsMany.handler(async ({ input, context }) => {
      const { workspace } = input;
      await requireWorkspace(context.db, workspace);
      await fileProvider(context, workspace);
      const images: string[] = [];
      for (const id of new Set(input.asset_ids)) {
        if ((await context.db.assets.getAsset(workspace, id))?.kind === 'image') images.push(id);
      }
      if (images.length === 0) throw badRequest('None of the selected assets is an image');
      const access = context.event.context.access!;
      const labelParts = { action: { type: 'ai_tag_assets' as const }, records: images.length };
      const run = await enqueueJob(
        context.db,
        { type: AI_TAG_JOB_TYPE, payloadSchema: tagPayloadSchema, maxAttempts: 2 },
        {
          asset_ids: images,
          label: bulkLabelText(labelParts, english),
          labelParts,
          reach: reachAtStart(access, 'bulk'),
          token_grant: null,
          token_id: tokenIdOf(context.event)
        },
        { workspaceId: workspace, createdBy: context.event.context.user.id }
      );
      return describeRun(context, run);
    }),

    listTagProposals: ai.listTagProposals.handler(async ({ input, context }) => {
      const { workspace, asset_id, status, cursor, limit } = input;
      await requireWorkspace(context.db, workspace);
      const rows = await context.db.ai.listTagProposals(workspace, {
        asset_id,
        status,
        before: cursor === undefined ? undefined : parseCursor(cursor),
        limit
      });
      return {
        items: await toApiTagProposals(context, workspace, rows),
        next_cursor: rows.length === limit ? cursorOf(rows.at(-1)!) : null
      };
    }),

    reviewTagProposals: ai.reviewTagProposals.handler(async ({ input, context }) => {
      const { workspace, ids, decision } = input;
      await requireWorkspace(context.db, workspace);
      const reviewer = {
        workspaceId: workspace,
        actor: context.event.context.user.id,
        token: tokenIdOf(context.event),
        changeSource: auditSourceOf(context.event)
      };
      const results = [];
      // One at a time: each is its own change, and one that fails leaves the others be
      for (const id of new Set(ids)) {
        try {
          await reviewTag(context.db, reviewer, id, decision);
          results.push({
            id,
            status: decision === 'accept' ? ('accepted' as const) : ('rejected' as const),
            stale: false,
            error: null
          });
        } catch (error) {
          const answer = suggestionHttpError(error);
          if (!(answer instanceof ORPCError)) {
            logger.error('Could not review a tag suggestion', error);
          }
          results.push({
            id,
            status: 'failed' as const,
            stale: false,
            error:
              answer instanceof ORPCError ? answer.message : 'The suggestion could not be reviewed'
          });
        }
      }
      return { results };
    })
  }
});

export const createAiHandler = (deps: AppDependencies, storage: FileStorage) => {
  const dependencies = aiDependencies(deps, storage);
  return createOrpcHandler(router, event => ({
    ...dependencies,
    db: deps.db,
    event: event as AuthenticatedEvent
  }));
};
