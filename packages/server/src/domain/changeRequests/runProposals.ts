import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { CHANGE_REQUEST_MAX_ITEMS } from '@hyllahq/api-types/changeRequestsContract';
import type { DatabaseAdapter } from '../../db/database';
import { english } from '../../i18n/translator';
import type { BulkLabel } from '../bulkActions/bulkLabel';
import { type NotificationParams, notificationText } from '../notifications/notificationParams';
import { notify } from '../notifications/notify';
import { groupsByAttribute } from '../workspace/recordAccess';
import {
  type Actor,
  createRequest,
  mayApprove,
  possibleApprovers,
  type ProposedInput,
  withdrawForRun
} from './changeRequestService';
import type { ChangeRequestDb, ChangeRequestItemDb } from './db/changeRequestsDatabase';
import { type Address, rehearseSourced, valueKey } from './proposedValues';

/*
 * What a bulk action or import proposes: a change request for each record, which are told about,
 * reviewed and taken back together.
 */

/** Submits the values a run proposes for one record, in as many requests as they need. */
export const proposeForRun = async (
  tx: DatabaseAdapter,
  actor: Actor,
  jobRunId: string,
  entityId: string,
  title: string,
  items: readonly ProposedInput[]
) => {
  for (let start = 0; start < items.length; start += CHANGE_REQUEST_MAX_ITEMS) {
    await createRequest(
      tx,
      actor,
      {
        entity_id: entityId,
        title: title.slice(0, 200),
        items: items.slice(start, start + CHANGE_REQUEST_MAX_ITEMS),
        submit: true
      },
      { jobRunId }
    );
  }
};

/** The values of the source that were rejected when last decided, by address. */
export const lastRejected = async (
  tx: DatabaseAdapter,
  workspaceId: string,
  entityId: string,
  source: string
) => {
  const decided = (
    await tx.changeRequests.listRequests(workspaceId, { viewer: '', entity_id: entityId })
  ).filter(({ status }) => status === 'approved' || status === 'rejected');
  const items = await tx.changeRequests.listItemsOf(decided.map(({ id }) => id));
  const seen = new Set<string>();
  const rejected = new Map<string, ChangeRequestItemDb>();
  // The latest decision about a value comes first
  for (const { id, status } of decided) {
    for (const item of items) {
      const key = valueKey(item);
      if (item.request_id !== id || item.source !== source || seen.has(key)) continue;
      seen.add(key);
      if (status === 'rejected') rejected.set(key, item);
    }
  }
  return rejected;
};

/**
 * Submits what an import proposes for one record in place of what the same person proposed from
 * the same source before and nobody has decided yet: values the import does not carry are kept,
 * the rest is replaced. Returns whether anything new was proposed, and why values were refused.
 */
export const proposeFromSource = async (
  tx: DatabaseAdapter,
  actor: Actor,
  jobRunId: string,
  entityId: string,
  title: string,
  source: string,
  /** The values the import has for the record, read from a row */
  covered: readonly { address: Address; item: ChangeRequestItemDb }[],
  /** Proposes values again that were rejected before, although the source sends the same */
  { again }: { again: boolean }
): Promise<{ proposed: boolean; refused: Map<string, string> }> => {
  const { workspaceId, userId } = actor;
  const refused = new Map<string, string>();
  let wanted: ChangeRequestItemDb[] = [];
  for (const { item } of covered) {
    const outcome = await rehearseSourced(tx, workspaceId, userId, entityId, item);
    if (outcome.refused !== null) refused.set(valueKey(item), outcome.refused);
    else if (outcome.changed) wanted.push(item);
  }
  if (wanted.length > 0 && !again) {
    const rejected = await lastRejected(tx, workspaceId, entityId, source);
    wanted = wanted.filter(
      item => !isDeepStrictEqual(rejected.get(valueKey(item))?.value, item.value)
    );
  }

  const has = new Set(covered.map(({ address }) => valueKey(address)));
  const earlier: ChangeRequestDb[] = [];
  const held: ChangeRequestItemDb[] = [];
  for (const request of await tx.changeRequests.listOpen(workspaceId, [entityId])) {
    if (request.status !== 'pending' || request.author !== userId || request.job_run_id === null) {
      continue;
    }
    const items = await tx.changeRequests.listItems(request.id);
    const replaces = items.some(item => has.has(valueKey(item)));
    if (!replaces || items.some(item => item.source !== source)) continue;
    earlier.push(request);
    held.push(...items);
  }
  const same = (item: ChangeRequestItemDb) =>
    held.some(
      other => valueKey(other) === valueKey(item) && isDeepStrictEqual(other.value, item.value)
    );
  const replaced = held.filter(item => has.has(valueKey(item)));
  if (wanted.length === replaced.length && wanted.every(same)) {
    return { proposed: false, refused };
  }

  await withdrawForRun(tx, earlier);
  const carried = new Map<string, ChangeRequestItemDb>();
  for (const item of held) {
    if (has.has(valueKey(item))) continue;
    const outcome = await rehearseSourced(tx, workspaceId, userId, entityId, item);
    if (outcome.refused === null && outcome.changed) carried.set(valueKey(item), item);
  }
  await proposeForRun(tx, actor, jobRunId, entityId, title, [...wanted, ...carried.values()]);
  return { proposed: wanted.length > 0, refused };
};

/** The requests of a run that wait for approval. */
export const pendingOfRun = (db: DatabaseAdapter, workspaceId: string, jobRunId: string) =>
  db.changeRequests.listRequests(workspaceId, {
    viewer: '',
    status: 'pending',
    job_run_id: jobRunId
  });

/**
 * Tells everyone who may approve something a run proposed, once each. Called when the run has
 * finished, and when it stops for good, as what it proposed until then waits all the same.
 */
export const notifyRunProposed = async (
  db: DatabaseAdapter,
  run: { id: string; workspace_id: string | null; created_by: string | null },
  label: BulkLabel | string
) => {
  if (run.workspace_id === null) return;
  const requests = await pendingOfRun(db, run.workspace_id, run.id);
  if (requests.length === 0) return;
  const groups = await groupsByAttribute(db, run.workspace_id);
  const structured = new Set(
    await db.changeRequests.listStructured(requests.map(request => request.id))
  );
  const author = run.created_by === null ? null : await db.auth.getUser(run.created_by);
  const params: NotificationParams = {
    type: 'run.submitted',
    user: author?.display_name ?? null,
    label,
    count: new Set(requests.map(request => request.entity_id)).size
  };
  for await (const approver of possibleApprovers(db, run.workspace_id, run.created_by)) {
    let concerned = false;
    for (const request of requests) {
      const items = await db.changeRequests.listItems(request.id);
      concerned = await mayApprove(db, approver, request, items, groups, structured);
      if (concerned) break;
    }
    if (!concerned) continue;
    await notify(db, {
      id: randomUUID(),
      workspace_id: run.workspace_id,
      user_id: approver.userId,
      kind: 'change.submitted',
      asset_id: null,
      change_request_id: null,
      view_id: null,
      job_run_id: run.id,
      ...notificationText(params, english),
      params,
      dedupe_key: `run.submitted:${run.id}:${requests.length}`,
      read_at: null,
      created_at: new Date()
    });
  }
};
