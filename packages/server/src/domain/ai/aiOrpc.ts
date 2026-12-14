import {
  aiContract,
  type AiConfigInput,
  type AiProposal,
  AI_MODEL_PROVIDERS
} from '@hyllahq/api-types/aiContract';
import { implement, ORPCError } from '@orpc/server';
import type { AppDependencies } from '../../app';
import type { AiConfig } from '../../config';
import { type AuthenticatedEvent, auditSourceOf, tokenIdOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createLogger } from '../../utils/logger';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { requireWorkspace } from '../../utils/orpcHelpers';
import { suggestionHttpError } from '../aiSuggestions/suggestionErrors';
import {
  reviewProposal,
  shownValue,
  SuggestionStaleError
} from '../aiSuggestions/suggestionService';
import { toApi } from '../values/valuesOrpc';
import { readTitles } from '../variants/variantTree';
import { groupsByAttribute, rightOnRecord, valueReachesOf } from '../workspace/recordAccess';
import { encryptSecret } from './aiEncryption';
import { askModel, baseUrlProblem, defaultProvider, resolveModelSettings } from './aiModel';
import { availableProviders, type AiDependencies } from './aiProviders';
import type { AiConfigDb, AiProposalDb } from './db/aiDatabase';

const logger = createLogger('ai');

type Context = AiDependencies & {
  db: AppDependencies['db'];
  event: AuthenticatedEvent;
};

export const aiDependencies = (deps: AppDependencies): AiDependencies => ({
  config: deps.config.ai,
  model: deps.aiModel ?? askModel
});

const base = implement(aiContract).$context<Context>().use(enforceAccess);

const badRequest = (message: string) => new ORPCError('BAD_REQUEST', { message });

const toApiConfig = (stored: AiConfigDb | null, config: AiConfig) => ({
  enabled: stored?.enabled ?? true,
  provider: stored?.provider ?? defaultProvider(config),
  has_api_key: Boolean(stored?.api_key_enc),
  base_url: stored?.base_url ?? null,
  model: stored?.model ?? null,
  temperature: stored?.temperature ?? null,
  system_prompt: stored?.system_prompt ?? null,
  can_store_keys: config.encryption !== undefined,
  installation_providers: AI_MODEL_PROVIDERS.filter(provider => config[provider] !== undefined),
  available: resolveModelSettings(stored, config) !== null
});

/**
 * The settings to store. A stored key is kept only while what it is sent to stays the same, so
 * that changing the provider or the base URL cannot send it somewhere else.
 */
const configToStore = (
  workspaceId: string,
  stored: AiConfigDb | null,
  input: AiConfigInput,
  config: AiConfig
): AiConfigDb => {
  const baseUrl = input.base_url?.trim() || null;
  if (baseUrl !== null) {
    if (input.provider !== 'openai') throw badRequest('Only openai takes a base URL');
    const problem = baseUrlProblem(baseUrl, config);
    if (problem !== null) throw badRequest(problem);
  }

  const sameTarget = stored?.provider === input.provider && stored.base_url === baseUrl;
  let apiKey = sameTarget ? stored.api_key_enc : null;
  if (input.api_key === null) apiKey = null;
  else if (input.api_key !== undefined) {
    if (!config.encryption) {
      throw badRequest('The installation cannot store API keys: AI_ENCRYPTION_KEY is not set');
    }
    apiKey = encryptSecret(input.api_key.trim(), config.encryption);
  } else if (stored?.api_key_enc && !sameTarget) {
    throw badRequest('Enter the API key again when changing the provider or the base URL');
  }
  if (baseUrl !== null && apiKey === null) throw badRequest('A base URL needs an API key');

  return {
    workspace_id: workspaceId,
    enabled: input.enabled,
    provider: input.provider,
    api_key_enc: apiKey,
    base_url: baseUrl,
    model: input.model?.trim() || null,
    temperature: input.temperature,
    system_prompt: input.system_prompt?.trim() || null,
    updated_at: new Date()
  };
};

const toApiProposals = async (
  context: Context,
  workspace: string,
  rows: AiProposalDb[]
): Promise<AiProposal[]> => {
  const { db } = context;
  const access = context.event.context.access!;
  const ids = [...new Set(rows.map(row => row.entity_id))];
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
      channel: row.channel
    };
    const open = row.status === 'proposed';
    const canReview =
      open &&
      (await rightOnRecord(db, access, workspace, row.entity_id, 'data.edit', {
        locale: row.locale,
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
        label: attribute.label,
        type: attribute.type
      },
      locale: toApi(row.locale),
      channel: toApi(row.channel),
      provider: row.provider,
      model: row.model,
      value: row.value,
      input: row.input,
      status: row.status,
      current_value: await shownValue(db, workspace, address, reaches(row.entity_id)),
      stale:
        open &&
        JSON.stringify(await shownValue(db, workspace, address)) !== JSON.stringify(row.base_value),
      can_review: canReview,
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

const cursorOf = (row: AiProposalDb) => `${row.created_at.toISOString()}|${row.id}`;

const parseCursor = (cursor: string) => {
  const [at = '', id = ''] = cursor.split('|');
  const createdAt = new Date(at);
  if (Number.isNaN(createdAt.getTime())) throw badRequest('The cursor is not valid');
  return { created_at: createdAt, id };
};

const ai = base.ai;

const router = base.router({
  ai: {
    getConfig: ai.getConfig.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return toApiConfig(await context.db.ai.getConfig(input.workspace), context.config);
    }),

    updateConfig: ai.updateConfig.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const { workspace, ...settings } = input;
      const stored = await context.db.ai.getConfig(workspace);
      const next = configToStore(workspace, stored, settings, context.config);
      await context.db.ai.saveConfig(next);
      return toApiConfig(next, context.config);
    }),

    status: ai.status.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const providers = await availableProviders(context.db, input.workspace, context);
      return {
        providers: providers.map(({ code, label, types }) => ({
          code,
          label,
          types: types === null ? null : [...types]
        }))
      };
    }),

    listProposals: ai.listProposals.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const { workspace, cursor, limit, status, entity_id, attribute_id } = input;
      const found: AiProposalDb[] = [];
      let before = cursor === undefined ? undefined : parseCursor(cursor);
      let next: string | null = null;
      // What the caller cannot read is left out, so a page may take several reads
      while (found.length < limit) {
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
          found.push(row);
          if (found.length === limit) {
            if (index < rows.length - 1 || rows.length === limit) next = cursorOf(row);
            break;
          }
        }
        if (rows.length < limit) break;
        const last = rows.at(-1)!;
        before = { created_at: last.created_at, id: last.id };
      }
      return { items: await toApiProposals(context, workspace, found), next_cursor: next };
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
          await reviewProposal(context.db, writer, id, decision, { overwriteStale });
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
            logger.error('Could not review a suggestion', error);
            results.push(failed('The suggestion could not be reviewed'));
          }
        }
      }
      return { results };
    })
  }
});

export const createAiHandler = (deps: AppDependencies) => {
  const dependencies = aiDependencies(deps);
  return createOrpcHandler(router, event => ({
    ...dependencies,
    db: deps.db,
    event: event as AuthenticatedEvent
  }));
};
