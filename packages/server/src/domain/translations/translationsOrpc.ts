import { translationsContract } from '@hyllahq/api-types/translationsContract';
import { implement } from '@orpc/server';
import type { AiConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { modelLabeller } from '../locales/modelLabels';
import { type AuthenticatedEvent, auditSourceOf, tokenIdOf } from '../../middleware/auth';
import type { ExternalConnectorEnv } from '../externalConnectors/externalConnector';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { requireWorkspace } from '../../utils/orpcHelpers';
import type { Actor } from '../changeRequests/changeRequestService';
import { orBadRequest, writeContext } from '../values/valuesOrpc';
import {
  cancelJob,
  checkJob,
  getJob,
  listJobs,
  listServices,
  sendJob,
  translationProvenance
} from './translationJobService';
import { suggestTranslation } from './translationSuggest';
import {
  listLanguages,
  listQueue,
  saveTranslation,
  translationAssistance
} from './translationService';

type Context = {
  db: DatabaseAdapter;
  ai: AiConfig;
  external: ExternalConnectorEnv;
  event: AuthenticatedEvent;
};

const base = implement(translationsContract).$context<Context>().use(enforceAccess);

const actorOf = (context: Context, workspace: string): Actor => ({
  workspaceId: workspace,
  userId: context.event.context.user.id,
  token: tokenIdOf(context.event),
  source: auditSourceOf(context.event),
  access: context.event.context.access!
});

const router = base.router({
  translations: {
    summary: base.translations.summary.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return listLanguages(context.db, context.event.context.access!, input.workspace);
    }),

    queue: base.translations.queue.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return listQueue(
        context.db,
        context.event.context.access!,
        input.workspace,
        input,
        await modelLabeller(context.db, input.workspace, context.event)
      );
    }),

    save: base.translations.save.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return orBadRequest(
        saveTranslation(
          context.db,
          actorOf(context, input.workspace),
          writeContext(context, input.workspace),
          input
        )
      );
    }),

    assistance: base.translations.assistance.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return translationAssistance(
        context.db,
        context.event.context.access!,
        input.workspace,
        input,
        await modelLabeller(context.db, input.workspace, context.event)
      );
    }),

    suggest: base.translations.suggest.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return suggestTranslation(
        context.db,
        context.external,
        context.event.context.access!,
        input.workspace,
        input
      );
    }),

    services: base.translations.services.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return listServices(context.db, input.workspace, context.ai);
    }),

    sendJob: base.translations.sendJob.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return sendJob(
        context.db,
        context.event.context.access!,
        context.event.context.user.id,
        input.workspace,
        context.ai,
        input
      );
    }),

    jobs: base.translations.jobs.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return listJobs(context.db, context.event.context.access!, input.workspace, input);
    }),

    job: base.translations.job.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return getJob(context.db, context.event.context.access!, input.workspace, input.id);
    }),

    checkJob: base.translations.checkJob.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return checkJob(
        context.db,
        context.event.context.access!,
        context.event.context.user.id,
        input.workspace,
        input.id
      );
    }),

    cancelJob: base.translations.cancelJob.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return cancelJob(context.db, context.event.context.access!, input.workspace, input.id);
    }),

    provenance: base.translations.provenance.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return translationProvenance(context.db, input.workspace, input);
    })
  }
});

export const createTranslationsHandler = (
  db: DatabaseAdapter,
  ai: AiConfig,
  external: ExternalConnectorEnv
) => createOrpcHandler(router, event => ({ db, ai, external, event: event as AuthenticatedEvent }));
