import {
  changeRequestsContract,
  type ChangeRequest
} from '@hyllahq/api-types/changeRequestsContract';
import {
  mayStructure,
  rehearseStructure,
  requireStructuralRights,
  sameStructure,
  visibleDiffs
} from './structuralChangeService';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { type AuthenticatedEvent, auditSourceOf, tokenIdOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { requireWorkspace } from '../../utils/orpcHelpers';
import { toApi } from '../values/valuesOrpc';
import { readTitles } from '../variants/variantTree';
import { groupsByAttribute, rightOnRecord, valueReachesOf } from '../workspace/recordAccess';
import {
  type Actor,
  approveRequest,
  createRequest,
  loadRequest,
  mayApprove,
  rehearse,
  rejectRequest,
  reopenRequest,
  type RequestRow,
  staleItems,
  saveEdits,
  submitRequest,
  updateDraft,
  withdrawRequest
} from './changeRequestService';
import type { ChangeRequestDb, ChangeRequestItemDb } from './db/changeRequestsDatabase';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(changeRequestsContract).$context<Context>().use(enforceAccess);

const actorOf = (context: Context, workspace: string): Actor => ({
  workspaceId: workspace,
  userId: context.event.context.user.id,
  token: tokenIdOf(context.event),
  source: auditSourceOf(context.event),
  access: context.event.context.access!
});

/** Requests as the API returns them, with names and, when asked, items and their state now. */
const toApiRequests = async (
  db: DatabaseAdapter,
  actor: Actor,
  rows: { request: ChangeRequestDb; items?: ChangeRequestItemDb[] }[],
  withItems: boolean
): Promise<ChangeRequest[]> => {
  const workspace = actor.workspaceId;
  const entityIds = [...new Set(rows.map(({ request }) => request.entity_id))];
  const reaches = await valueReachesOf(db, actor.access, workspace, entityIds);
  const [titles, entities, attributes, groups] = await Promise.all([
    readTitles(db, workspace, entityIds, reaches),
    Promise.all(entityIds.map(id => db.entities.getEntity(workspace, id))),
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

  const result: ChangeRequest[] = [];
  for (const { request, items = [] } of rows) {
    let apiItems: ChangeRequest['items'];
    let structural: ChangeRequest['structural'];
    if (withItems) {
      const open = request.status === 'draft' || request.status === 'pending';
      const stale = open ? await staleItems(db, request, items) : new Set<string>();
      const errors = open
        ? await rehearse(db, workspace, actor.userId, request.entity_id, items)
        : new Map<string, string>();
      apiItems = [];
      for (const item of items) {
        // Values out of the reader's reach are left out, as everywhere else
        const right = await rightOnRecord(
          db,
          actor.access,
          workspace,
          request.entity_id,
          'data.view',
          {
            locale: item.locale,
            catalog: item.catalog,
            channel: item.channel,
            attributeGroups: groups.get(item.attribute_id) ?? []
          }
        );
        if (right !== 'allowed') continue;
        const attribute = attributeById.get(item.attribute_id);
        const key = `${item.attribute_id}:${toApi(item.locale)}:${toApi(item.catalog)}:${toApi(item.channel)}`;
        const live = open
          ? ((
              await db.values.getCandidate({
                workspace_id: workspace,
                entity_id: request.entity_id,
                attribute_id: item.attribute_id,
                locale: item.locale,
                catalog: item.catalog,
                channel: item.channel,
                source: 'ui'
              })
            )?.value ?? null)
          : null;
        apiItems.push({
          attribute_id: item.attribute_id,
          locale: toApi(item.locale),
          catalog: toApi(item.catalog),
          channel: toApi(item.channel),
          value: item.value,
          attribute: {
            id: item.attribute_id,
            code: attribute?.code ?? item.attribute_id,
            label: attribute?.label ?? attribute?.code ?? item.attribute_id
          },
          base_value: item.base_value,
          current_value: live,
          stale: stale.has(key),
          error: errors.get(key) ?? null
        });
      }
    }
    if (withItems) {
      const held = await db.changeRequests.getStructure(request.id);
      if (held) {
        const permitted = await mayStructure(
          db,
          actor,
          request.entity_id,
          held.changes,
          'data.view'
        );
        let stale = false;
        let error: string | null = null;
        if (permitted && (request.status === 'draft' || request.status === 'pending')) {
          try {
            const { structure } = await rehearseStructure(
              db,
              actor,
              request.entity_id,
              held.changes
            );
            stale = !sameStructure(held, structure);
          } catch (caught) {
            if (!(caught instanceof ORPCError)) throw caught;
            stale = true;
            error = caught.message;
          }
        }
        structural = {
          changes: permitted ? held.changes : [],
          diffs: permitted ? await visibleDiffs(db, actor, held.diffs) : [],
          stale,
          error
        };
      }
    }
    result.push({
      id: request.id,
      entity: {
        id: request.entity_id,
        entity_type_id: typeOf.get(request.entity_id) ?? '',
        title: titles.get(request.entity_id) ?? request.entity_id
      },
      title: request.title,
      status: request.status,
      author: await person(request.author),
      submitted_at: request.submitted_at?.toISOString() ?? null,
      decided_by: await person(request.decided_by),
      decision_token: request.decision_token,
      decided_at: request.decided_at?.toISOString() ?? null,
      decision_comment: request.decision_comment,
      created_at: request.created_at.toISOString(),
      updated_at: request.updated_at.toISOString(),
      ...(apiItems === undefined
        ? {}
        : { items: apiItems, may_approve: await mayApprove(db, actor, request, items, groups) }),
      ...(structural === undefined ? {} : { structural })
    });
  }
  return result;
};

const one = async (db: DatabaseAdapter, actor: Actor, row: RequestRow) =>
  (await toApiRequests(db, actor, [row], true))[0]!;

/** The requests on records the actor can read, narrowed to the ones that wait for them if asked. */
export const visibleRequests = async (
  db: DatabaseAdapter,
  actor: Actor,
  filter: {
    status?: ChangeRequest['status'] | undefined;
    entity_id?: string | undefined;
    mine?: boolean;
  },
  awaitingMe: boolean
) => {
  const requests = await db.changeRequests.listRequests(actor.workspaceId, {
    viewer: actor.userId,
    ...(filter.status === undefined ? {} : { status: filter.status }),
    ...(filter.entity_id === undefined ? {} : { entity_id: filter.entity_id }),
    ...(filter.mine === true ? { author: actor.userId } : {})
  });
  const groups = awaitingMe ? await groupsByAttribute(db, actor.workspaceId) : new Map();
  const visible: ChangeRequestDb[] = [];
  for (const request of requests) {
    const right = await rightOnRecord(
      db,
      actor.access,
      actor.workspaceId,
      request.entity_id,
      'data.view'
    );
    if (right !== 'allowed') continue;
    if (awaitingMe) {
      if (request.status !== 'pending') continue;
      const items = await db.changeRequests.listItems(request.id);
      if (!(await mayApprove(db, actor, request, items, groups))) continue;
    }
    visible.push(request);
  }
  return visible;
};

const router = base.router({
  changeRequests: {
    preview: base.changeRequests.preview.handler(async ({ input, context }) => {
      const actor = actorOf(context, input.workspace);
      await requireStructuralRights(
        context.db,
        actor,
        input.entity_id,
        input.structural_changes,
        'data.edit'
      );
      return (
        await rehearseStructure(context.db, actor, input.entity_id, input.structural_changes, true)
      ).projection!;
    }),
    apply: base.changeRequests.apply.handler(async ({ input, context }) =>
      saveEdits(
        context.db,
        actorOf(context, input.workspace),
        input.entity_id,
        input.items,
        input.structural_changes,
        input.expected_structure
      )
    ),
    list: base.changeRequests.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const actor = actorOf(context, input.workspace);
      const visible = await visibleRequests(context.db, actor, input, input.awaiting_me);
      const page = visible.slice(input.offset, input.offset + input.limit);
      return {
        items: await toApiRequests(
          context.db,
          actor,
          page.map(request => ({ request })),
          false
        ),
        total: visible.length
      };
    }),

    count: base.changeRequests.count.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const actor = actorOf(context, input.workspace);
      const awaiting = await visibleRequests(context.db, actor, { status: 'pending' }, true);
      const drafts = await context.db.changeRequests.listRequests(input.workspace, {
        viewer: actor.userId,
        status: 'draft',
        author: actor.userId
      });
      return { awaiting_me: awaiting.length, drafts: drafts.length };
    }),

    get: base.changeRequests.get.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const actor = actorOf(context, input.workspace);
      return one(context.db, actor, await loadRequest(context.db, actor, input.id));
    }),

    create: base.changeRequests.create.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const actor = actorOf(context, input.workspace);
      return one(context.db, actor, await createRequest(context.db, actor, input));
    }),

    update: base.changeRequests.update.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const actor = actorOf(context, input.workspace);
      return one(context.db, actor, await updateDraft(context.db, actor, input.id, input));
    }),

    submit: base.changeRequests.submit.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const actor = actorOf(context, input.workspace);
      return one(context.db, actor, await submitRequest(context.db, actor, input.id));
    }),

    withdraw: base.changeRequests.withdraw.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const actor = actorOf(context, input.workspace);
      return one(context.db, actor, await withdrawRequest(context.db, actor, input.id));
    }),

    reopen: base.changeRequests.reopen.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const actor = actorOf(context, input.workspace);
      return one(context.db, actor, await reopenRequest(context.db, actor, input.id));
    }),

    approve: base.changeRequests.approve.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const actor = actorOf(context, input.workspace);
      return one(context.db, actor, await approveRequest(context.db, actor, input.id, input));
    }),

    reject: base.changeRequests.reject.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const actor = actorOf(context, input.workspace);
      return one(
        context.db,
        actor,
        await rejectRequest(context.db, actor, input.id, input.comment)
      );
    })
  }
});

export { router as changeRequestsRouter };

export const createChangeRequestsHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({
    db,
    event: event as AuthenticatedEvent
  }));
