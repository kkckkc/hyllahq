import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { authorize } from '@hyllahq/api-types/permissions';
import type { EntitySearchFilterInput, ListOptions } from '@hyllahq/api-types/entitiesContract';
import type { RecordFilter } from '@hyllahq/api-types/recordFilter';
import { fromFlatFilter, oldFormAs } from '@hyllahq/api-types/recordFilterConversion';
import { savedViewSchema, savedViewsContract } from '@hyllahq/api-types/savedViewsContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import { requireSupported } from '../filters/filterProblems';
import type { SavedViewDb } from './db/savedViewsDatabase';
import { viewMatches } from './viewMatches';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(savedViewsContract).$context<Context>().use(enforceAccess);

/** The filter and list options given for a view, in either form. */
const searchOf = (given: {
  query?: EntitySearchFilterInput | undefined;
  record_filter?: RecordFilter | undefined;
  list_options?: ListOptions | undefined;
}) => ({
  ...(given.query === undefined ? {} : fromFlatFilter(given.query)),
  ...(given.record_filter === undefined ? {} : { record_filter: given.record_filter }),
  ...(given.list_options === undefined ? {} : { list_options: given.list_options })
});

const notFound = () => new ORPCError('NOT_FOUND', { message: 'Saved view not found' });

/** The view, if the caller may see it: their own, or one shared with the workspace. */
const requireView = async (context: Context, workspace: string, id: string) => {
  await requireWorkspace(context.db, workspace);
  const view = await context.db.savedViews.getView(workspace, id);
  if (
    view === null ||
    (view.visibility === 'private' && view.user_id !== context.event.context.user.id)
  ) {
    throw notFound();
  }
  return view;
};

const toViews = async (context: Context, workspace: string, views: SavedViewDb[]) => {
  const userId = context.event.context.user.id;
  const watched = new Set(await context.db.savedViews.listWatchedViewIds(workspace, userId));
  const owners = new Map<string, string>();
  for (const { user_id } of views) {
    if (owners.has(user_id)) continue;
    const owner = await context.db.auth.getUser(user_id);
    owners.set(user_id, owner?.display_name ?? owner?.username ?? '');
  }
  return views.map(({ workspace_id, user_id, ...view }) => ({
    ...view,
    query: oldFormAs(savedViewSchema.shape.query, view),
    owned: user_id === userId,
    owner_name: owners.get(user_id) ?? '',
    watching: watched.has(view.id),
    created_at: view.created_at.toISOString(),
    updated_at: view.updated_at.toISOString()
  }));
};

const toView = async (context: Context, view: SavedViewDb) =>
  (await toViews(context, view.workspace_id, [view]))[0]!;

const router = base.router({
  savedViews: {
    list: base.savedViews.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const views = await context.db.savedViews.listViews(
        input.workspace,
        context.event.context.user.id,
        input.entity_type_id
      );
      return toViews(context, input.workspace, views);
    }),

    get: base.savedViews.get.handler(async ({ input, context }) =>
      toView(context, await requireView(context, input.workspace, input.id))
    ),

    create: base.savedViews.create.handler(async ({ input, context }) => {
      const { workspace, query, record_filter, list_options, ...fields } = input;
      await requireWorkspace(context.db, workspace);
      found(
        await context.db.entities.getEntityType(workspace, fields.entity_type_id),
        'Entity type not found'
      );
      const now = new Date();
      const view: SavedViewDb = {
        ...fields,
        record_filter: { match: 'all', conditions: [] },
        list_options: {},
        ...searchOf({ query, record_filter, list_options }),
        id: randomUUID(),
        workspace_id: workspace,
        user_id: context.event.context.user.id,
        created_at: now,
        updated_at: now
      };
      await requireSupported(context.db, workspace, view.record_filter);
      await context.db.savedViews.createView(view);
      return toView(context, view);
    }),

    update: base.savedViews.update.handler(async ({ input, context }) => {
      const { workspace, id, ...changes } = input;
      const view = await requireView(context, workspace, id);
      if (view.user_id !== context.event.context.user.id) {
        throw new ORPCError('FORBIDDEN', { message: 'Only the owner can change this view' });
      }
      const updated: SavedViewDb = {
        ...view,
        name: changes.name ?? view.name,
        visibility: changes.visibility ?? view.visibility,
        ...searchOf(changes),
        columns: changes.columns === undefined ? view.columns : changes.columns,
        updated_at: new Date()
      };
      if (changes.query !== undefined || changes.record_filter !== undefined) {
        await requireSupported(context.db, workspace, updated.record_filter);
      }
      await context.db.core.transaction(async tx => {
        if (!(await tx.savedViews.updateView(updated))) throw notFound();
        if (updated.visibility === 'private') {
          await tx.savedViews.deleteOtherWatches(id, view.user_id);
        }
        // Editing the filters is not a change to tell watchers about
        if (!isDeepStrictEqual(updated.record_filter, view.record_filter)) {
          await tx.savedViews.resetWatches(id, updated.updated_at);
        }
      });
      return toView(context, updated);
    }),

    delete: base.savedViews.delete.handler(async ({ input, context }) => {
      const view = await requireView(context, input.workspace, input.id);
      const isOwner = view.user_id === context.event.context.user.id;
      if (!isOwner && !authorize(context.event.context.access!, 'members.manage')) {
        throw new ORPCError('FORBIDDEN', { message: 'Only the owner can delete this view' });
      }
      return { deleted: await context.db.savedViews.deleteView(input.workspace, input.id) };
    }),

    watch: base.savedViews.watch.handler(async ({ input, context }) => {
      const view = await requireView(context, input.workspace, input.id);
      // What matches now is where watching starts; nothing is sent for it
      const matches = await viewMatches(context.db, context.event.context.access!, view);
      if (matches === null) {
        throw new ORPCError('FORBIDDEN', { message: 'You do not have access to this locale' });
      }
      await context.db.savedViews.createWatch({
        view_id: view.id,
        user_id: context.event.context.user.id,
        match_ids: matches,
        checked_at: new Date()
      });
      return toView(context, view);
    }),

    unwatch: base.savedViews.unwatch.handler(async ({ input, context }) => {
      const view = await requireView(context, input.workspace, input.id);
      await context.db.savedViews.deleteWatch(view.id, context.event.context.user.id);
      return toView(context, view);
    })
  }
});

export const createSavedViewsHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({ db, event: event as AuthenticatedEvent }));
