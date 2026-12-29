import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { DatabaseAdapter } from '../../db/database';
import { english } from '../../i18n/translator';
import { type NotificationParams, notificationText } from '../notifications/notificationParams';
import { notify } from '../notifications/notify';
import type { RuleDb } from '../rules/db/rulesDatabase';
import type { RehearsedValue } from '../rules/rehearseRule';
import { ruleSource } from '../rules/ruleUnits';
import { entityChain } from '../values/valueService';
import { groupsByAttribute } from '../workspace/recordAccess';
import { mayApprove, possibleApprovers, withdrawForRun } from './changeRequestService';
import type { ChangeRequestDb, ChangeRequestItemDb } from './db/changeRequestsDatabase';
import { replacedValue, valueKey } from './proposedValues';
import { lastRejected } from './runProposals';

/*
 * What a rule proposes: one change request for each record, without an author. It follows the
 * record, so the rule replaces or withdraws it as what the rule reads changes.
 */

const openOf = async (tx: DatabaseAdapter, workspaceId: string, code: string, entityId: string) =>
  (await tx.changeRequests.listOpen(workspaceId, [entityId])).filter(
    ({ rule_code, status }) => rule_code === code && status === 'pending'
  );

/** Takes back what the rule proposes for the record. Returns whether there was anything. */
export const withdrawRuleProposals = async (
  tx: DatabaseAdapter,
  workspaceId: string,
  code: string,
  entityId: string
) => {
  const open = await openOf(tx, workspaceId, code, entityId);
  await withdrawForRun(tx, open);
  return open.length > 0;
};

const isArchived = async (tx: DatabaseAdapter, workspaceId: string, entityId: string) => {
  for (const id of await entityChain(tx, workspaceId, entityId)) {
    if ((await tx.entities.getEntity(workspaceId, id))?.status === 'archived') return true;
  }
  return false;
};

/**
 * Makes the open request of the rule on a record hold these values and nothing else. One that
 * does already is left as it is. A value that was rejected is left out for as long as what the
 * rule read is the same. Returns the request when there is a new one. Run in a transaction.
 */
export const syncRuleProposals = async (
  tx: DatabaseAdapter,
  rule: Pick<RuleDb, 'workspace_id' | 'code' | 'name'>,
  entityId: string,
  values: readonly RehearsedValue[]
): Promise<ChangeRequestDb | null> => {
  const { workspace_id: workspaceId, code } = rule;
  const source = ruleSource(code);
  const id = randomUUID();
  const wanted: ChangeRequestItemDb[] = [];
  if (values.length > 0 && !(await isArchived(tx, workspaceId, entityId))) {
    const rejected = await lastRejected(tx, workspaceId, entityId, source);
    for (const { target, value, inputsHash } of values) {
      const address = {
        attribute_id: target.attributeId,
        locale: target.locale,
        catalog: target.catalog,
        channel: target.channel
      };
      const refused = rejected.get(valueKey(address));
      if (refused?.inputs_hash === inputsHash && isDeepStrictEqual(refused.value, value)) continue;
      wanted.push({
        request_id: id,
        ...address,
        value,
        base_value: await replacedValue(tx, workspaceId, entityId, { ...address, source }),
        source,
        raw_ref: null,
        inputs_hash: inputsHash
      });
    }
  }

  const open = await openOf(tx, workspaceId, code, entityId);
  const [current] = open;
  if (current && open.length === 1) {
    const held = new Map(
      (await tx.changeRequests.listItems(current.id)).map(item => [valueKey(item), item])
    );
    const same =
      held.size === wanted.length &&
      wanted.every(item => {
        const other = held.get(valueKey(item));
        return (
          other !== undefined &&
          isDeepStrictEqual(other.value, item.value) &&
          isDeepStrictEqual(other.base_value ?? null, item.base_value ?? null)
        );
      });
    if (same) {
      // A reviewer sees the same, but a rejection is of what the rule reads now
      if (wanted.some(item => held.get(valueKey(item))?.inputs_hash !== item.inputs_hash)) {
        await tx.changeRequests.replaceItems(current.id, wanted);
      }
      if (current.title !== rule.name) {
        await tx.changeRequests.updateRequest({ ...current, title: rule.name }, 'pending');
      }
      return null;
    }
  }

  // Replaced rather than changed, so that nobody approves something else than they were shown
  await withdrawForRun(tx, open);
  if (wanted.length === 0) return null;
  const now = new Date();
  const request: ChangeRequestDb = {
    id,
    workspace_id: workspaceId,
    entity_id: entityId,
    title: rule.name,
    status: 'pending',
    author: null,
    submitted_at: now,
    decided_by: null,
    decision_token: null,
    decided_at: null,
    decision_comment: null,
    job_run_id: null,
    rule_code: code,
    created_at: now,
    updated_at: now
  };
  await tx.changeRequests.insertRequest(request, wanted);
  return request;
};

/**
 * Tells everyone who may approve one of the requests that the rule has proposed something, once a
 * day at most: a rule follows every change, so there can be very many.
 */
export const notifyRuleProposed = async (
  db: DatabaseAdapter,
  rule: Pick<RuleDb, 'workspace_id' | 'code' | 'name'>,
  requests: readonly ChangeRequestDb[]
) => {
  if (requests.length === 0) return;
  const { workspace_id: workspaceId, code, name } = rule;
  const groups = await groupsByAttribute(db, workspaceId);
  const now = new Date();
  const params: NotificationParams = { type: 'rule.submitted', rule: name };
  for await (const approver of possibleApprovers(db, workspaceId, null)) {
    let first: ChangeRequestDb | undefined;
    for (const request of requests) {
      const items = await db.changeRequests.listItems(request.id);
      if (!(await mayApprove(db, approver, request, items, groups, new Set()))) continue;
      first = request;
      break;
    }
    if (!first) continue;
    await notify(db, {
      id: randomUUID(),
      workspace_id: workspaceId,
      user_id: approver.userId,
      kind: 'change.submitted',
      asset_id: null,
      change_request_id: first.id,
      view_id: null,
      job_run_id: null,
      ...notificationText(params, english),
      params,
      dedupe_key: `rule.submitted:${workspaceId}:${code}:${now.toISOString().slice(0, 10)}`,
      read_at: null,
      created_at: now
    });
  }
};
