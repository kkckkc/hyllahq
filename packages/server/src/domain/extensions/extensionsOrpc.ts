import { aiSource } from '@hyllahq/api-types/attributeOwnership';
import { extensionsContract } from '@hyllahq/api-types/extensionsContract';
import { implement, ORPCError } from '@orpc/server';
import type { AppDependencies } from '../../app';
import type { DatabaseAdapter } from '../../db/database';
import type { FileStorage } from '../../storage/fileStorage';
import { findConnector } from '../../plugins/extensions';
import { listInstalledPlugins } from '../../plugins/serverPlugin';
import { type AuthenticatedEvent, auditSourceOf, tokenIdOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import { availableProviders, type AiDependencies } from '../ai/aiProviders';
import { aiDependencies } from '../ai/aiOrpc';
import type { AiProposalDb } from '../ai/db/aiDatabase';
import { orSuggestionHttpError } from '../aiSuggestions/suggestionErrors';
import { reviewProposal, suggestValue } from '../aiSuggestions/suggestionService';
import {
  CONNECTOR_JOB_TYPE,
  connectorPayloadSchema,
  createConnectorJob
} from '../connectors/connectorJob';
import type { JobRunDb } from '../jobs/db/jobsDatabase';
import { enqueueJob } from '../jobs/enqueueJob';
import type { WriteContext } from '../values/valueService';
import { toApi, toStored } from '../values/valuesOrpc';
import { viewableValues } from '../workspace/recordAccess';

type Context = AiDependencies & { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(extensionsContract).$context<Context>().use(enforceAccess);

const MAX_RECORD_ERRORS = 100;

const writeContext = (context: Context, workspaceId: string): WriteContext => ({
  workspaceId,
  actor: context.event.context.user.id,
  token: tokenIdOf(context.event),
  changeSource: auditSourceOf(context.event)
});

const toRun = async (db: DatabaseAdapter, run: JobRunDb) => {
  const { connector, direction } = connectorPayloadSchema.parse(run.payload);
  const errors = await db.jobs.listRecordErrors(run.id, 0, MAX_RECORD_ERRORS);
  return {
    id: run.id,
    connector,
    direction,
    status: run.status,
    progress: {
      done: run.progress_done,
      changed: run.progress_changed,
      failed: run.progress_failed,
      unchanged: run.progress_unchanged
    },
    error: run.error,
    record_errors: errors.map(({ record_ref, field, code, message }) => ({
      record_ref,
      field,
      code,
      message
    }))
  };
};

const toSuggestion = (proposal: AiProposalDb) => ({
  id: proposal.id,
  attribute_id: proposal.attribute_id,
  locale: toApi(proposal.locale),
  catalog: toApi(proposal.catalog),
  channel: toApi(proposal.channel),
  source: aiSource(proposal.provider),
  state:
    proposal.status === 'accepted'
      ? ('active' as const)
      : proposal.status === 'proposed'
        ? ('proposed' as const)
        : ('rejected' as const),
  value: proposal.value,
  model: proposal.model
});

type AddressInput = {
  workspace: string;
  id: string;
  attribute_id: string;
  locale: string;
  catalog: string;
  channel: string;
};

/** The attribute and address of a request about a value of an entity that exists. */
const requireAddress = async (db: DatabaseAdapter, input: AddressInput) => {
  await requireWorkspace(db, input.workspace);
  found(await db.entities.getEntity(input.workspace, input.id), 'Entity not found');
  const attribute = found(
    await db.attributes.getAttribute(input.workspace, input.attribute_id),
    'Attribute not found'
  );
  return {
    attribute,
    address: {
      entityId: input.id,
      attributeId: input.attribute_id,
      locale: toStored(input.locale),
      catalog: toStored(input.catalog),
      channel: toStored(input.channel)
    }
  };
};

const review = async (
  context: Context,
  input: AddressInput & { provider: string; overwrite_stale?: boolean },
  decision: 'accept' | 'reject'
) => {
  const { address } = await requireAddress(context.db, input);
  const proposal = await context.db.ai.latestProposal({
    workspace_id: input.workspace,
    entity_id: address.entityId,
    attribute_id: address.attributeId,
    locale: address.locale,
    catalog: address.catalog,
    channel: address.channel,
    provider: input.provider
  });
  if (!proposal) throw new ORPCError('NOT_FOUND', { message: 'Suggestion not found' });
  return toSuggestion(
    await orSuggestionHttpError(
      reviewProposal(context.db, writeContext(context, input.workspace), proposal.id, decision, {
        overwriteStale: input.overwrite_stale
      })
    )
  );
};

const extensions = base.extensions;

const router = base.router({
  extensions: {
    list: extensions.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return listInstalledPlugins().map(plugin => {
        const item = ({ code, label }: { code: string; label: string }) => ({
          code: `${plugin.code}.${code}`,
          label
        });
        return {
          code: plugin.code,
          rules: (plugin.rules ?? []).map(rule => ({
            ...item(rule),
            inputs: rule.inputs,
            target: rule.target
          })),
          connectors: (plugin.connectors ?? []).map(connector => ({
            ...item(connector),
            directions: (['push', 'pull'] as const).filter(direction => connector[direction])
          })),
          ai_providers: (plugin.aiProviders ?? []).map(item)
        };
      });
    }),

    runConnector: extensions.runConnector.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const connector = found(findConnector(input.connector) ?? null, 'Connector not found');
      if (!connector.item[input.direction]) {
        throw new ORPCError('BAD_REQUEST', {
          message: `The connector cannot ${input.direction}`
        });
      }
      const run = await enqueueJob(
        context.db,
        createConnectorJob(context.db),
        { connector: input.connector, direction: input.direction },
        { workspaceId: input.workspace, createdBy: context.event.context.user.id }
      );
      return toRun(context.db, run);
    }),

    connectorRun: extensions.connectorRun.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const run = await context.db.jobs.getRun(input.run_id);
      if (run?.job_type !== CONNECTOR_JOB_TYPE || run.workspace_id !== input.workspace) {
        throw new ORPCError('NOT_FOUND', { message: 'Run not found' });
      }
      return toRun(context.db, run);
    }),

    suggest: extensions.suggest.handler(async ({ input, context }) => {
      const { attribute, address } = await requireAddress(context.db, input);
      const provider = found(
        (await availableProviders(context.db, input.workspace, context)).find(
          candidate => candidate.code === input.provider
        ) ?? null,
        'AI provider not found'
      );
      const readable = await viewableValues(
        context.db,
        context.event.context.access!,
        input.workspace,
        input.id
      );
      return toSuggestion(
        await orSuggestionHttpError(
          suggestValue(
            context.db,
            writeContext(context, input.workspace),
            provider,
            attribute,
            address,
            {
              instructions: input.instructions ?? null,
              readable,
              timeoutMs: context.config.timeoutMs
            }
          )
        )
      );
    }),

    acceptSuggestion: extensions.acceptSuggestion.handler(({ input, context }) =>
      review(context, input, 'accept')
    ),
    rejectSuggestion: extensions.rejectSuggestion.handler(({ input, context }) =>
      review(context, input, 'reject')
    )
  }
});

export const createExtensionsHandler = (deps: AppDependencies, storage: FileStorage) => {
  const dependencies = aiDependencies(deps, storage);
  return createOrpcHandler(router, event => ({
    ...dependencies,
    db: deps.db,
    event: event as AuthenticatedEvent
  }));
};
