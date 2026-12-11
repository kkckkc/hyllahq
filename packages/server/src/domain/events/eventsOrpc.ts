import { eventsContract } from '@hyllahq/api-types/eventsContract';
import { implement } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { requireWorkspace } from '../../utils/orpcHelpers';
import { readEvents } from './eventFeed';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(eventsContract).$context<Context>().use(enforceAccess);

const router = base.router({
  events: {
    list: base.events.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return readEvents(context.db, {
        workspace: input.workspace,
        access: context.event.context.access!,
        after: input.after,
        limit: input.limit
      });
    }),

    head: base.events.head.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return {
        position: await context.db.events.headSequence(input.workspace)
      };
    })
  }
});

export const createEventsHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({
    db,
    event: event as AuthenticatedEvent
  }));
