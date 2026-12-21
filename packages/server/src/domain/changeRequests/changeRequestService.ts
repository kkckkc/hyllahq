import type { StructuralChange } from '@hyllahq/api-types/structuralChangesContract';
import { CHANGE_REQUEST_MAX_ITEMS } from '@hyllahq/api-types/changeRequestsContract';
import {
  applyStructure,
  mayStructure,
  rehearseStructure,
  requireStructuralRights,
  requireStructureRevision,
  sameStructure
} from './structuralChangeService';
import { openChangeSet } from '../history/historyService';
import { requireUnmerged } from '../merges/mergedRecords';
import { notify } from '../notifications/notify';
import { english } from '../../i18n/translator';
import { type NotificationParams, notificationText } from '../notifications/notificationParams';
import { isDeepStrictEqual } from 'node:util';
import { randomUUID } from 'node:crypto';
import { UI_SOURCE } from '@hyllahq/api-types/attributeOwnership';
import type {
  ChangeRequestItemInput,
  ChangeRequestStatus
} from '@hyllahq/api-types/changeRequestsContract';
import { type Access, authorize, authorizeSomewhere } from '@hyllahq/api-types/permissions';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { requireDirectWrite } from '../changePolicy/changePolicyService';
import { writeValues } from '../records/bulkWrite';
import { applyTranslation } from '../translations/translationApply';
import { readTitles } from '../variants/variantTree';
import { sameScope } from '../values/valueScope';
import { isValueRefusal, keyOf } from '../values/valueService';
import { toApi, toStored } from '../values/valuesOrpc';
import { toAccess } from '../workspace/access';
import {
  groupsByAttribute,
  requireRecordRight,
  rightOnRecord,
  valueReachesOf
} from '../workspace/recordAccess';
import type { ChangeRequestDb, ChangeRequestItemDb } from './db/changeRequestsDatabase';

/** Who acts, and what they may do. */
export type Actor = {
  workspaceId: string;
  userId: string;
  token?: string | null;
  source?: string;
  access: Access;
};

const notFound = () => new ORPCError('NOT_FOUND', { message: 'Change request not found' });
const wrongState = (message: string) => new ORPCError('CONFLICT', { message });
const requireItems = (items: readonly unknown[], changes: readonly unknown[]) => {
  const count = items.length + changes.length;
  if (count < 1 || count > CHANGE_REQUEST_MAX_ITEMS)
    throw new ORPCError('BAD_REQUEST', {
      message: 'A request must have between 1 and 500 changes'
    });
};

const stageStructure = async (
  db: DatabaseAdapter,
  actor: Actor,
  entityId: string,
  changes: readonly StructuralChange[]
) => {
  if (changes.length === 0) return null;
  await requireStructuralRights(db, actor, entityId, changes, 'data.edit');
  return (await rehearseStructure(db, actor, entityId, changes)).structure;
};

const requireHeldStructure = async (
  db: DatabaseAdapter,
  actor: Actor,
  request: ChangeRequestDb,
  capability: 'data.edit' | 'data.approve'
) => {
  const held = await db.changeRequests.getStructure(request.id);
  if (held)
    await requireStructuralRights(db, actor, request.entity_id, held.changes, capability, true);
  return held;
};

export const saveEdits = async (
  db: DatabaseAdapter,
  actor: Actor,
  entityId: string,
  inputs: readonly ChangeRequestItemInput[],
  changes: readonly StructuralChange[],
  expectedStructure?: string
) =>
  db.core.transaction(async tx => {
    requireItems(inputs, changes);
    // A save is a direct write, which the change policy can have the actor propose instead
    requireDirectWrite(actor.access);
    const groups = await groupsByAttribute(tx, actor.workspaceId);
    for (const input of inputs) {
      requireDirectWrite(actor.access, groups.get(input.attribute_id) ?? []);
    }
    await requireUnmerged(tx, actor.access, actor.workspaceId, entityId);
    const items = await stage(tx, actor, entityId, inputs, '');
    await requireStructuralRights(tx, actor, entityId, changes, 'data.edit');
    const changeSet = await openChangeSet(tx, {
      workspaceId: actor.workspaceId,
      actor: actor.userId,
      token: actor.token ?? null,
      source: actor.source ?? 'ui'
    });
    if (items.length)
      await writeValues(
        tx,
        {
          workspaceId: actor.workspaceId,
          actor: actor.userId,
          token: actor.token ?? null,
          source: actor.source ?? 'ui',
          changeSet
        },
        entityId,
        toValues(items),
        false
      );
    const applied = await applyStructure(tx, actor, entityId, changes, changeSet);
    await requireStructureRevision(tx, actor, applied, expectedStructure);
    return { ok: true };
  });

const valueKey = (
  item: Pick<ChangeRequestItemDb, 'attribute_id' | 'locale' | 'catalog' | 'channel'>
) => `${item.attribute_id}:${toApi(item.locale)}:${toApi(item.catalog)}:${toApi(item.channel)}`;

/** The value set by hand at an address; null when there is none. */
const currentValue = async (
  db: DatabaseAdapter,
  workspaceId: string,
  entityId: string,
  item: Pick<ChangeRequestItemDb, 'attribute_id' | 'locale' | 'catalog' | 'channel'>
) => {
  const candidate = await db.values.getCandidate(
    keyOf(workspaceId, {
      entityId,
      attributeId: item.attribute_id,
      locale: item.locale,
      catalog: item.catalog,
      channel: item.channel,
      source: UI_SOURCE
    })
  );
  return candidate === null || candidate.state === 'rejected' ? null : (candidate.value ?? null);
};

/** Holds the actor to what they may do with every value, before anything is read or written. */
const requireValueRights = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  entityId: string,
  items: readonly Pick<ChangeRequestItemDb, 'attribute_id' | 'locale' | 'catalog' | 'channel'>[],
  capability: 'data.edit' | 'data.approve'
) => {
  const groups = await groupsByAttribute(db, workspace);
  for (const item of items) {
    await requireRecordRight(db, access, workspace, entityId, capability, true, {
      locale: item.locale,
      catalog: item.catalog,
      channel: item.channel,
      attributeGroups: groups.get(item.attribute_id) ?? []
    });
  }
};

const toValues = (items: readonly ChangeRequestItemDb[]) =>
  items.map(item => ({
    attribute_id: item.attribute_id,
    locale: toApi(item.locale),
    catalog: toApi(item.catalog),
    channel: toApi(item.channel),
    value: item.value ?? null
  }));

/** The messages of values that would be refused now, by value; nothing is written. */
export const rehearse = async (
  db: DatabaseAdapter,
  workspaceId: string,
  userId: string,
  entityId: string,
  items: readonly ChangeRequestItemDb[]
): Promise<Map<string, string>> => {
  try {
    await writeValues(db, { workspaceId, actor: userId }, entityId, toValues(items), true);
    return new Map();
  } catch (error) {
    if (!(error instanceof ORPCError)) throw error;
    const fields = (error.data as { field_errors?: Record<string, string> } | undefined)
      ?.field_errors;
    if (fields === undefined) throw error;
    return new Map(Object.entries(fields));
  }
};

/**
 * Turns the items a client sends into stored ones, noting what each value is now. Throws for a
 * value that could not be proposed; nothing is written.
 */
export const stage = async (
  db: DatabaseAdapter,
  actor: Actor,
  entityId: string,
  inputs: readonly ChangeRequestItemInput[],
  requestId: string
): Promise<ChangeRequestItemDb[]> => {
  await requireUnmerged(db, actor.access, actor.workspaceId, entityId);
  const seen = new Set<string>();
  const items: ChangeRequestItemDb[] = [];
  for (const input of inputs) {
    const item = {
      request_id: requestId,
      attribute_id: input.attribute_id,
      locale: toStored(input.locale),
      catalog: toStored(input.catalog),
      channel: toStored(input.channel),
      value: input.value ?? null,
      base_value: null as unknown
    };
    const key = valueKey(item);
    if (seen.has(key)) {
      throw new ORPCError('BAD_REQUEST', { message: `The value ${key} is proposed twice` });
    }
    seen.add(key);
    item.base_value = await currentValue(db, actor.workspaceId, entityId, item);
    items.push(item);
  }
  await requireValueRights(db, actor.access, actor.workspaceId, entityId, items, 'data.edit');
  const errors = await rehearse(db, actor.workspaceId, actor.userId, entityId, items);
  if (errors.size > 0) {
    throw new ORPCError('BAD_REQUEST', {
      message: [...errors.values()].join('. '),
      data: { field_errors: Object.fromEntries(errors) }
    });
  }
  return items;
};

export type RequestRow = { request: ChangeRequestDb; items: ChangeRequestItemDb[] };

/** A request the actor may see: a draft only to its author, anything else with the record. */
export const loadRequest = async (
  db: DatabaseAdapter,
  actor: Actor,
  id: string
): Promise<RequestRow> => {
  const request = await db.changeRequests.getRequest(actor.workspaceId, id);
  if (request === null || (request.status === 'draft' && request.author !== actor.userId)) {
    throw notFound();
  }
  const right = await rightOnRecord(
    db,
    actor.access,
    actor.workspaceId,
    request.entity_id,
    'data.view'
  );
  if (right !== 'allowed') throw notFound();
  return { request, items: await db.changeRequests.listItems(id) };
};

const requireAuthor = (request: ChangeRequestDb, actor: Actor) => {
  if (request.author !== actor.userId) {
    throw new ORPCError('FORBIDDEN', { message: 'Only the author of a request may do this' });
  }
};

const requireStatus = (request: ChangeRequestDb, ...allowed: ChangeRequestStatus[]) => {
  if (!allowed.includes(request.status)) {
    throw wrongState(`The request is ${request.status}`);
  }
};

/**
 * A request its author is about to change. They must still be allowed to edit every value it
 * holds, as their access may have narrowed since, or they may be calling with a narrower token.
 */
const loadOwnRequest = async (
  db: DatabaseAdapter,
  actor: Actor,
  id: string,
  ...allowed: ChangeRequestStatus[]
): Promise<RequestRow> => {
  const row = await loadRequest(db, actor, id);
  requireAuthor(row.request, actor);
  requireStatus(row.request, ...allowed);
  await requireValueRights(
    db,
    actor.access,
    actor.workspaceId,
    row.request.entity_id,
    row.items,
    'data.edit'
  );
  await requireHeldStructure(db, actor, row.request, 'data.edit');
  return row;
};

const save = async (
  db: DatabaseAdapter,
  request: ChangeRequestDb,
  patch: Partial<ChangeRequestDb>
) => {
  const updated = { ...request, ...patch, updated_at: new Date() };
  if (!(await db.changeRequests.updateRequest(updated, request.status))) {
    throw wrongState('The change request status changed. Reload the request and try again.');
  }
  return updated;
};

/** What to call a record when telling someone about it: a title they may read, or else its id. */
const recordName = async (db: DatabaseAdapter, access: Access, workspace: string, id: string) => {
  const reaches = await valueReachesOf(db, access, workspace, [id]);
  return (await readTitles(db, workspace, [id], reaches)).get(id) ?? id;
};

/** Tells the people who may approve the request that it waits for them. */
const notifyApprovers = async (
  db: DatabaseAdapter,
  request: ChangeRequestDb,
  items: ChangeRequestItemDb[]
) => {
  const workspace = request.workspace_id;
  const groups = await groupsByAttribute(db, workspace);
  const author = request.author === null ? null : await db.auth.getUser(request.author);
  const candidates = new Set(
    (await db.workspaces.listMemberGrants(workspace))
      .filter(grant => grant.capabilities.includes('data.approve'))
      .map(grant => grant.user_id)
  );
  for (const userId of candidates) {
    if (userId === request.author) continue;
    const user = await db.auth.getUser(userId);
    if (!user?.is_active) continue;
    const access = toAccess(user, await db.workspaces.listUserGrants(userId, workspace));
    if (!(await mayApprove(db, { workspaceId: workspace, userId, access }, request, items, groups)))
      continue;
    const record = await recordName(db, access, workspace, request.entity_id);
    const params: NotificationParams = {
      type: 'change.submitted',
      user: author?.display_name ?? null,
      record,
      request: request.title
    };
    await notify(db, {
      id: randomUUID(),
      workspace_id: workspace,
      user_id: userId,
      kind: 'change.submitted',
      asset_id: null,
      change_request_id: request.id,
      view_id: null,
      job_run_id: null,
      ...notificationText(params, english),
      params,
      dedupe_key: `change.submitted:${request.id}:${request.submitted_at?.toISOString() ?? ''}`,
      read_at: null,
      created_at: new Date()
    });
  }
};

/** Tells the author how the request was decided. */
const notifyAuthor = async (
  db: DatabaseAdapter,
  request: ChangeRequestDb,
  kind: 'change.approved' | 'change.rejected'
) => {
  if (request.author === null || request.author === request.decided_by) return;
  const author = await db.auth.getUser(request.author);
  if (!author) return;
  const access = toAccess(
    author,
    await db.workspaces.listUserGrants(author.id, request.workspace_id)
  );
  const record = await recordName(db, access, request.workspace_id, request.entity_id);
  const decider = request.decided_by === null ? null : await db.auth.getUser(request.decided_by);
  const params: NotificationParams = {
    type: kind,
    user: decider?.display_name ?? null,
    record,
    comment: request.decision_comment ?? request.title
  };
  await notify(db, {
    id: randomUUID(),
    workspace_id: request.workspace_id,
    user_id: request.author,
    kind,
    asset_id: null,
    change_request_id: request.id,
    view_id: null,
    job_run_id: null,
    ...notificationText(params, english),
    params,
    dedupe_key: `${kind}:${request.id}:${request.decided_at?.toISOString() ?? ''}`,
    read_at: null,
    created_at: new Date()
  });
};

export const createRequest = async (
  db: DatabaseAdapter,
  actor: Actor,
  input: {
    entity_id: string;
    title: string;
    items: readonly ChangeRequestItemInput[];
    structural_changes?: readonly StructuralChange[] | undefined;
    expected_structure?: string | undefined;
    submit: boolean;
  }
): Promise<RequestRow> =>
  db.core.transaction(async tx => {
    const entity = await tx.entities.getEntity(actor.workspaceId, input.entity_id);
    if (entity === null) throw new ORPCError('NOT_FOUND', { message: 'Entity not found' });
    requireItems(input.items, input.structural_changes ?? []);
    const id = randomUUID();
    const structure = await stageStructure(
      tx,
      actor,
      input.entity_id,
      input.structural_changes ?? []
    );
    await requireStructureRevision(tx, actor, structure, input.expected_structure);
    const items = await stage(tx, actor, input.entity_id, input.items, id);
    const now = new Date();
    const request: ChangeRequestDb = {
      id,
      workspace_id: actor.workspaceId,
      entity_id: input.entity_id,
      title: input.title,
      status: input.submit ? 'pending' : 'draft',
      author: actor.userId,
      submitted_at: input.submit ? now : null,
      decided_by: null,
      decision_token: null,
      decided_at: null,
      decision_comment: null,
      created_at: now,
      updated_at: now
    };
    await tx.changeRequests.insertRequest(request, items);
    if (structure) await tx.changeRequests.setStructure(id, structure);
    if (input.submit) await notifyApprovers(tx, request, items);
    return { request, items };
  });

export const updateDraft = async (
  db: DatabaseAdapter,
  actor: Actor,
  id: string,
  input: {
    title?: string | undefined;
    items?: readonly ChangeRequestItemInput[] | undefined;
    structural_changes?: readonly StructuralChange[] | undefined;
    expected_structure?: string | undefined;
  }
): Promise<RequestRow> =>
  db.core.transaction(async tx => {
    const { request, items } = await loadOwnRequest(tx, actor, id, 'draft');
    let held = items;
    if (input.items !== undefined) {
      held = await stage(tx, actor, request.entity_id, input.items, id);
      await tx.changeRequests.replaceItems(id, held);
    }
    const structure =
      input.structural_changes === undefined
        ? await tx.changeRequests.getStructure(id)
        : await stageStructure(tx, actor, request.entity_id, input.structural_changes);
    await requireStructureRevision(tx, actor, structure, input.expected_structure);
    requireItems(held, structure?.changes ?? []);
    if (input.structural_changes !== undefined) await tx.changeRequests.setStructure(id, structure);
    const updated = await save(
      tx,
      request,
      input.title === undefined ? {} : { title: input.title }
    );
    return { request: updated, items: held };
  });

export const submitRequest = async (
  db: DatabaseAdapter,
  actor: Actor,
  id: string
): Promise<RequestRow> =>
  db.core.transaction(async tx => {
    const { request, items } = await loadOwnRequest(tx, actor, id, 'draft');
    const structure = await tx.changeRequests.getStructure(id);
    if (structure) {
      const current = await stageStructure(tx, actor, request.entity_id, structure.changes);
      if (!current || !sameStructure(structure, current))
        throw wrongState('Structural changes are stale. Refresh the draft before submitting.');
    }
    const now = new Date();
    const updated = await save(tx, request, { status: 'pending', submitted_at: now });
    await notifyApprovers(tx, updated, items);
    return { request: updated, items };
  });

export const withdrawRequest = async (
  db: DatabaseAdapter,
  actor: Actor,
  id: string
): Promise<RequestRow> =>
  db.core.transaction(async tx => {
    const { request, items } = await loadOwnRequest(tx, actor, id, 'draft', 'pending');
    return { request: await save(tx, request, { status: 'withdrawn' }), items };
  });

export const reopenRequest = async (
  db: DatabaseAdapter,
  actor: Actor,
  id: string
): Promise<RequestRow> =>
  db.core.transaction(async tx => {
    const { request, items } = await loadOwnRequest(tx, actor, id, 'rejected', 'withdrawn');
    return {
      request: await save(tx, request, {
        status: 'draft',
        submitted_at: null,
        decided_by: null,
        decision_token: null,
        decided_at: null,
        decision_comment: null
      }),
      items
    };
  });

/** The items whose value set by hand is not the one they were proposed against. */
export const staleItems = async (
  db: DatabaseAdapter,
  request: ChangeRequestDb,
  items: readonly ChangeRequestItemDb[]
) => {
  const stale = new Set<string>();
  for (const item of items) {
    const current = await currentValue(db, request.workspace_id, request.entity_id, item);
    if (!isDeepStrictEqual(current, item.base_value ?? null)) stale.add(valueKey(item));
  }
  return stale;
};

export const approveRequest = async (
  db: DatabaseAdapter,
  actor: Actor,
  id: string,
  input: { comment?: string | undefined; overwrite_stale: boolean }
): Promise<RequestRow> =>
  db.core.transaction(async tx => {
    const { request, items } = await loadRequest(tx, actor, id);
    requireStatus(request, 'pending');
    await requireValueRights(
      tx,
      actor.access,
      actor.workspaceId,
      request.entity_id,
      items,
      'data.approve'
    );
    const structure = await requireHeldStructure(tx, actor, request, 'data.approve');
    const approver = await tx.auth.getUser(actor.userId);
    const note = input.comment === undefined || input.comment === '' ? '' : `: ${input.comment}`;
    const token = actor.token ?? null;
    const message = `Approved by ${approver?.display_name ?? actor.userId} — ${request.title}${note}`;
    const changeSet = structure
      ? await openChangeSet(tx, {
          workspaceId: actor.workspaceId,
          actor: actor.userId,
          token: actor.token ?? null,
          source: actor.source ?? 'ui',
          message
        })
      : undefined;
    if (structure && changeSet) {
      await requireStructuralRights(
        tx,
        actor,
        request.entity_id,
        structure.changes,
        'data.approve'
      );
      try {
        const applied = await applyStructure(
          tx,
          actor,
          request.entity_id,
          structure.changes,
          changeSet,
          request.author ?? actor.userId
        );
        if (!sameStructure(structure, applied))
          throw wrongState('Structural changes are stale. Refresh and resubmit the request.');
      } catch (error) {
        if (
          error instanceof ORPCError &&
          ['BAD_REQUEST', 'NOT_FOUND', 'CONFLICT'].includes(error.code)
        ) {
          throw wrongState('Structural changes are stale. Refresh and resubmit the request.');
        }
        throw error;
      }
    }
    if (!input.overwrite_stale) {
      const stale = await staleItems(tx, request, items);
      if (stale.size > 0) {
        throw wrongState(
          `Values changed after they were proposed: ${[...stale].join(', ')}. Review them, or approve with overwrite_stale`
        );
      }
    }
    // Translations a service returned are written as its source, with their provenance
    const translated = await tx.translations.listItemsOfRequest(actor.workspaceId, request.id);
    const rest: ChangeRequestItemDb[] = [];
    for (const item of items) {
      const returned = translated.find(
        candidate => candidate.attribute_id === item.attribute_id && sameScope(candidate, item)
      );
      const job = returned && (await tx.translations.getJob(actor.workspaceId, returned.job_id));
      if (!returned || !job) {
        rest.push(item);
        continue;
      }
      try {
        await applyTranslation(
          tx,
          {
            actor: request.author ?? actor.userId,
            token,
            message,
            ...(changeSet ? { lazyChangeSet: async () => changeSet } : {})
          },
          job,
          returned,
          item.value
        );
      } catch (error) {
        if (!(error instanceof Error) || !isValueRefusal(error)) throw error;
        throw new ORPCError('BAD_REQUEST', { message: error.message });
      }
      await tx.translations.updateItem({ ...returned, status: 'applied', value: item.value });
    }
    if (rest.length > 0) {
      await writeValues(
        tx,
        {
          workspaceId: actor.workspaceId,
          actor: actor.userId,
          token,
          source: actor.source ?? 'ui',
          valueProvenance: { actor: request.author ?? actor.userId, token: null },
          message,
          ...(changeSet ? { changeSet } : {})
        },
        request.entity_id,
        toValues(rest),
        false
      );
    }
    const updated = await save(tx, request, {
      status: 'approved',
      decided_by: actor.userId,
      decision_token: token,
      decided_at: new Date(),
      decision_comment: input.comment === '' ? null : (input.comment ?? null)
    });
    await notifyAuthor(tx, updated, 'change.approved');
    return { request: updated, items };
  });

export const rejectRequest = async (
  db: DatabaseAdapter,
  actor: Actor,
  id: string,
  comment: string
): Promise<RequestRow> =>
  db.core.transaction(async tx => {
    const { request, items } = await loadRequest(tx, actor, id);
    requireStatus(request, 'pending');
    await requireValueRights(
      tx,
      actor.access,
      actor.workspaceId,
      request.entity_id,
      items,
      'data.approve'
    );
    await requireHeldStructure(tx, actor, request, 'data.approve');
    const updated = await save(tx, request, {
      status: 'rejected',
      decided_by: actor.userId,
      decided_at: new Date(),
      decision_comment: comment
    });
    await notifyAuthor(tx, updated, 'change.rejected');
    return { request: updated, items };
  });

/** Whether the actor may approve every value of the request. */
export const mayApprove = async (
  db: DatabaseAdapter,
  actor: Actor,
  request: ChangeRequestDb,
  items: readonly ChangeRequestItemDb[],
  groups: Map<string, string[]>
) => {
  if (!authorizeSomewhere(actor.access, 'data.approve')) return false;
  const structure = await db.changeRequests.getStructure(request.id);
  if (
    structure &&
    !(await mayStructure(db, actor, request.entity_id, structure.changes, 'data.approve'))
  )
    return false;
  if (authorize(actor.access, 'data.approve')) return true;
  if (items.length === 0 && !structure) return false;
  for (const item of items) {
    const right = await rightOnRecord(
      db,
      actor.access,
      actor.workspaceId,
      request.entity_id,
      'data.approve',
      {
        locale: item.locale,
        catalog: item.catalog,
        channel: item.channel,
        attributeGroups: groups.get(item.attribute_id) ?? []
      }
    );
    if (right !== 'allowed') return false;
  }
  return true;
};
