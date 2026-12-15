import { translationsContract } from '@hyllahq/api-types/translationsContract';
import { implement } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { type AuthenticatedEvent, auditSourceOf, tokenIdOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { requireWorkspace } from '../../utils/orpcHelpers';
import type { Actor } from '../changeRequests/changeRequestService';
import { orBadRequest, writeContext } from '../values/valuesOrpc';
import { listLanguages, listQueue, saveTranslation } from './translationService';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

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
      return listQueue(context.db, context.event.context.access!, input.workspace, input);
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
    })
  }
});

export const createTranslationsHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({ db, event: event as AuthenticatedEvent }));
