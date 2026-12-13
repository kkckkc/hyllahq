import { extensionsContract } from '@hyllahq/api-types/extensionsContract';
import { AttributeValueError } from '@hyllahq/api-types/attributeTypes/definition';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { findAiProvider, findConnector } from '../../plugins/extensions';
import { listInstalledPlugins } from '../../plugins/serverPlugin';
import { type AuthenticatedEvent, auditSourceOf, tokenIdOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import {
  aiSource,
  reviewSuggestion,
  SuggestionFailedError,
  SuggestionNotFoundError,
  SuggestionStateError,
  suggestValue
} from '../aiSuggestions/suggestionService';
import {
  CONNECTOR_JOB_TYPE,
  connectorPayloadSchema,
  createConnectorJob
} from '../connectors/connectorJob';
import type { JobRunDb } from '../jobs/db/jobsDatabase';
import { enqueueJob } from '../jobs/enqueueJob';
import type { ValueCandidateDb } from '../values/db/valuesDatabase';
import { OwnershipError, ValueError, type WriteContext } from '../values/valueService';
import { toApi, toStored } from '../values/valuesOrpc';
import { viewableValues } from '../workspace/recordAccess';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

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

const toSuggestion = (candidate: ValueCandidateDb) => ({
  attribute_id: candidate.attribute_id,
  locale: toApi(candidate.locale),
  channel: toApi(candidate.channel),
  source: candidate.source,
  state: candidate.state,
  value: candidate.value,
  model: candidate.raw_ref
});

const orHttpError = async <T>(promise: Promise<T>) => {
  try {
    return await promise;
  } catch (error) {
    if (error instanceof SuggestionNotFoundError) {
      throw new ORPCError('NOT_FOUND', { message: error.message });
    }
    if (error instanceof SuggestionStateError) {
      throw new ORPCError('CONFLICT', { message: error.message });
    }
    if (error instanceof SuggestionFailedError) {
      throw new ORPCError('BAD_GATEWAY', { message: error.message, cause: error.cause });
    }
    if (error instanceof OwnershipError) {
      throw new ORPCError('FORBIDDEN', { message: error.message });
    }
    if (error instanceof ValueError || error instanceof AttributeValueError) {
      throw new ORPCError('BAD_REQUEST', { message: error.message });
    }
    throw error;
  }
};

type AddressInput = {
  workspace: string;
  id: string;
  attribute_id: string;
  locale: string;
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
      channel: toStored(input.channel)
    }
  };
};

const review = async (
  context: Context,
  input: AddressInput & { provider: string },
  decision: 'accept' | 'reject'
) => {
  const { address } = await requireAddress(context.db, input);
  return toSuggestion(
    await orHttpError(
      reviewSuggestion(
        context.db,
        writeContext(context, input.workspace),
        { ...address, source: aiSource(input.provider) },
        decision
      )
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
      const provider = found(findAiProvider(input.provider) ?? null, 'AI provider not found');
      const readable = await viewableValues(
        context.db,
        context.event.context.access!,
        input.workspace,
        input.id
      );
      return toSuggestion(
        await orHttpError(
          suggestValue(
            context.db,
            writeContext(context, input.workspace),
            provider,
            attribute,
            address,
            { instructions: input.instructions ?? null, readable }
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

export const createExtensionsHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({
    db,
    event: event as AuthenticatedEvent
  }));
