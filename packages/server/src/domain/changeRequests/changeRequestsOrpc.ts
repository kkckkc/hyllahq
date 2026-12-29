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
import { authorize } from '@hyllahq/api-types/permissions';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { labellerIn, nameLocalesOf } from '../locales/modelLabels';
import { type AuthenticatedEvent, auditSourceOf, tokenIdOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { requireWorkspace } from '../../utils/orpcHelpers';
import { english } from '../../i18n/translator';
import { bulkLabelText } from '../bulkActions/bulkLabel';
import { enqueueJob } from '../jobs/enqueueJob';
import { reachAtStart } from '../transfers/runAuthority';
import { describeRun } from '../transfers/transfersOrpc';
import { toApi } from '../values/valuesOrpc';
import { readTitles } from '../variants/variantTree';
import { groupsByAttribute, rightOnRecord, valueReachesOf } from '../workspace/recordAccess';
import {
  type Actor,
  approveRequest,
  byHand,
  createRequest,
  loadRequest,
  mayApprove,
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
import { decideRequests } from './decideRequests';
import { createDecideRunJob } from './decideRunJob';
import { rehearse, replacedValue, valueKey } from './proposedValues';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(changeRequestsContract).$context<Context>().use(enforceAccess);

const actorOf = (context: Context, workspace: string): Actor => ({
  workspaceId: workspace,
  userId: context.event.context.user.id,
  token: tokenIdOf(context.event),
  source: auditSourceOf(context.event),
  access: context.event.context.access!,
  nameLocales: nameLocalesOf(context.event)
});

const ruleNames = async (db: DatabaseAdapter, workspace: string) =>
  new Map((await db.rules.listRules(workspace)).map(({ code, name }) => [code, name]));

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
  const nameOf = await labellerIn(db, workspace, actor.nameLocales ?? []);
  const rules = rows.some(({ request }) => request.rule_code !== null)
    ? await ruleNames(db, workspace)
    : new Map<string, string>();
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
        const key = valueKey(item);
        const live = open ? await replacedValue(db, workspace, request.entity_id, item) : null;
        apiItems.push({
          attribute_id: item.attribute_id,
          locale: toApi(item.locale),
          catalog: toApi(item.catalog),
          channel: toApi(item.channel),
          value: item.value,
          attribute: {
            id: item.attribute_id,
            code: attribute?.code ?? item.attribute_id,
            label: attribute ? nameOf(attribute) : item.attribute_id
          },
          base_value: item.base_value,
          source: item.source,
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
      job_run_id: request.job_run_id,
      rule:
        request.rule_code === null
          ? null
          : {
              code: request.rule_code,
              // A deleted rule leaves its decided requests, which were named after it
              name: rules.get(request.rule_code) ?? request.title
            },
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
    job_run_id?: string | undefined;
    rule_code?: string | undefined;
    without_run?: boolean;
  },
  awaitingMe: boolean
) => {
  const requests = await db.changeRequests.listRequests(actor.workspaceId, {
    viewer: actor.userId,
    ...(filter.status === undefined ? {} : { status: filter.status }),
    ...(filter.entity_id === undefined ? {} : { entity_id: filter.entity_id }),
    ...(filter.mine === true ? { author: actor.userId } : {}),
    ...(filter.job_run_id === undefined ? {} : { job_run_id: filter.job_run_id }),
    ...(filter.rule_code === undefined ? {} : { rule_code: filter.rule_code }),
    ...(filter.without_run === true ? { without_run: true } : {})
  });
  const groups = awaitingMe ? await groupsByAttribute(db, actor.workspaceId) : new Map();
  // A run proposes for thousands of records, so what they hold is read together
  const pending = awaitingMe ? requests.filter(({ status }) => status === 'pending') : [];
  const ids = pending.map(request => request.id);
  const structured = new Set(await db.changeRequests.listStructured(ids));
  const itemsOf = new Map<string, ChangeRequestItemDb[]>();
  // Whoever approves everything is not asked about each value
  if (!authorize(actor.access, 'data.approve')) {
    for (const item of await db.changeRequests.listItemsOf(ids)) {
      const held = itemsOf.get(item.request_id) ?? [];
      held.push(item);
      itemsOf.set(item.request_id, held);
    }
  }
  const visible: ChangeRequestDb[] = [];
  for (const request of awaitingMe ? pending : requests) {
    const right = await rightOnRecord(
      db,
      actor.access,
      actor.workspaceId,
      request.entity_id,
      'data.view'
    );
    if (right !== 'allowed') continue;
    if (awaitingMe) {
      const items = itemsOf.get(request.id) ?? [];
      if (!(await mayApprove(db, actor, request, items, groups, structured))) continue;
    }
    visible.push(request);
  }
  return visible;
};

/** Starts the job that decides all of these requests, which a run or a rule proposed. */
const startDecision = async (
  context: Context,
  actor: Actor,
  requests: readonly ChangeRequestDb[],
  {
    of,
    decision,
    comment
  }: { of: string | null; decision: 'approve' | 'reject'; comment: string | null }
) => {
  const [first] = requests;
  if (first === undefined) {
    throw new ORPCError('NOT_FOUND', {
      message: `Nothing of the ${of === null ? 'rule' : 'run'} waits for your approval`
    });
  }
  const labelParts = {
    action: {
      type: decision === 'approve' ? ('approve_run' as const) : ('reject_run' as const),
      run: first.title
    },
    records: requests.length
  };
  const queued = await enqueueJob(
    context.db,
    createDecideRunJob(context.db),
    {
      of,
      ids: requests.map(request => request.id),
      decision,
      comment,
      author: first.author,
      run_title: first.title,
      source: auditSourceOf(context.event),
      label: bulkLabelText(labelParts, english),
      labelParts,
      reach: reachAtStart(actor.access, 'decide'),
      token_grant: null,
      token_id: tokenIdOf(context.event)
    },
    { workspaceId: actor.workspaceId, createdBy: actor.userId }
  );
  return describeRun(context, queued);
};

const commentOf = ({ decision, comment }: { decision: string; comment?: string | undefined }) => {
  if (decision === 'reject' && !comment) {
    throw new ORPCError('BAD_REQUEST', { message: 'Say why the changes are rejected' });
  }
  return comment || null;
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
      const visible = await visibleRequests(
        context.db,
        actor,
        { ...input, rule_code: input.rule, without_run: input.without_runs },
        input.awaiting_me
      );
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

    runs: base.changeRequests.runs.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const actor = actorOf(context, input.workspace);
      const runs = new Map<string, ChangeRequestDb[]>();
      for (const request of await visibleRequests(context.db, actor, { status: 'pending' }, true)) {
        if (request.job_run_id === null) continue;
        const held = runs.get(request.job_run_id) ?? [];
        held.push(request);
        runs.set(request.job_run_id, held);
      }
      return Promise.all(
        [...runs].map(async ([id, requests]) => {
          const { author, title, submitted_at } = requests[0]!;
          const user = author === null ? null : await context.db.auth.getUser(author);
          return {
            job_run_id: id,
            title,
            author: author === null ? null : { id: author, name: user?.display_name ?? author },
            submitted_at: submitted_at?.toISOString() ?? null,
            pending: requests.length
          };
        })
      );
    }),

    decideRun: base.changeRequests.decideRun.handler(async ({ input, context }) => {
      const { workspace, job_run_id: of, decision } = input;
      await requireWorkspace(context.db, workspace);
      const comment = commentOf(input);
      const run = await context.db.jobs.getRun(of);
      if (run?.workspace_id === workspace && ['queued', 'running'].includes(run.status)) {
        throw new ORPCError('CONFLICT', { message: 'The run is still proposing changes' });
      }
      const actor = actorOf(context, workspace);
      const requests = await visibleRequests(
        context.db,
        actor,
        { status: 'pending', job_run_id: of },
        true
      );
      return startDecision(context, actor, requests, { of, decision, comment });
    }),

    ruleProposals: base.changeRequests.ruleProposals.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const actor = actorOf(context, input.workspace);
      const names = await ruleNames(context.db, input.workspace);
      const rules = new Map<string, ChangeRequestDb[]>();
      for (const request of await visibleRequests(context.db, actor, { status: 'pending' }, true)) {
        if (request.rule_code === null) continue;
        const held = rules.get(request.rule_code) ?? [];
        held.push(request);
        rules.set(request.rule_code, held);
      }
      return [...rules].map(([code, requests]) => ({
        code,
        name: names.get(code) ?? requests[0]!.title,
        submitted_at: requests[0]!.submitted_at?.toISOString() ?? null,
        pending: requests.length
      }));
    }),

    decideRule: base.changeRequests.decideRule.handler(async ({ input, context }) => {
      const { workspace, code, decision } = input;
      await requireWorkspace(context.db, workspace);
      const comment = commentOf(input);
      const actor = actorOf(context, workspace);
      const requests = await visibleRequests(
        context.db,
        actor,
        { status: 'pending', rule_code: code },
        true
      );
      return startDecision(context, actor, requests, { of: null, decision, comment });
    }),

    decide: base.changeRequests.decide.handler(async ({ input, context }) => {
      const { workspace, ids, decision } = input;
      await requireWorkspace(context.db, workspace);
      const actor = actorOf(context, workspace);
      const comment = input.comment ?? '';
      if (decision === 'reject' && comment === '') {
        throw new ORPCError('BAD_REQUEST', { message: 'Say why the changes are rejected' });
      }
      return { results: await decideRequests(context.db, actor, ids, { decision, comment }) };
    }),

    get: base.changeRequests.get.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const actor = actorOf(context, input.workspace);
      return one(context.db, actor, await loadRequest(context.db, actor, input.id));
    }),

    create: base.changeRequests.create.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const actor = actorOf(context, input.workspace);
      return one(
        context.db,
        actor,
        await createRequest(context.db, actor, { ...input, items: byHand(input.items) })
      );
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
