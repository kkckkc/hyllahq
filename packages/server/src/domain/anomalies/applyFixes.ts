import { BUILT_IN_AI_PROVIDER } from '@hyllahq/api-types/aiContract';
import { AI_ANOMALY_KIND, type AnomalyApplyResult } from '@hyllahq/api-types/anomaliesContract';
import { aiSource, UI_SOURCE } from '@hyllahq/api-types/attributeOwnership';
import { authorize, type Access } from '@hyllahq/api-types/permissions';
import { ORPCError } from '@orpc/server';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { DatabaseAdapter } from '../../db/database';
import { suggestionHttpError } from '../aiSuggestions/suggestionErrors';
import { shownValue } from '../aiSuggestions/suggestedValue';
import {
  reviewProposal,
  storeProposal,
  SuggestionStateError
} from '../aiSuggestions/suggestionService';
import { mustPropose } from '../changePolicy/changePolicyService';
import { type Actor, createRequest } from '../changeRequests/changeRequestService';
import { requireUnmerged } from '../merges/mergedRecords';
import { setAsideOutranking } from '../values/setAside';
import { toApi } from '../values/valuesOrpc';
import { sameScope } from '../values/valueScope';
import { setValue } from '../values/valueService';
import type { AnomalyDb, ListedAnomalyDb } from './db/anomaliesDatabase';
import { addressOf, observationsOf, valueHash } from './observations';

/**
 * What a user is told of a finding. What is usual, or what the AI model read, comes from values that
 * someone limited to a part may not see; a hint about the unit, and the fix it leads to, comes from
 * the value itself.
 */
export const visibleDetail = (
  access: Access,
  { detail }: Pick<AnomalyDb, 'detail'>
): AnomalyDb['detail'] => {
  if (authorize(access, 'data.view')) return detail;
  const { unit_hint, fix } = detail;
  if (unit_hint === undefined) return {};
  return { unit_hint, ...(fix === undefined ? {} : { fix }) };
};

type Fix = { row: ListedAnomalyDb; value: unknown };

/** Refuses a fix for another value than the one that was flagged. */
const requireUnchanged = async (db: DatabaseAdapter, workspaceId: string, row: AnomalyDb) => {
  const address = addressOf(row);
  const current = (await observationsOf(db, workspaceId, [row.entity_id])).find(
    observation => addressOf(observation) === address
  );
  if (current === undefined || valueHash(current.value) !== row.value_hash) {
    throw new SuggestionStateError('The value has changed since it was scanned');
  }
};

const requireOnce = (fixes: readonly Fix[]) => {
  const addresses = fixes.map(({ row }) => addressOf(row));
  if (new Set(addresses).size < addresses.length) {
    throw new SuggestionStateError('More than one fix is selected for the same value');
  }
};

/** Saves a fix: one of the scan as an edit by hand, one of the model as an accepted suggestion. */
const applyFix = (db: DatabaseAdapter, actor: Actor, { row, value }: Fix) =>
  db.core.transaction(async tx => {
    const { workspaceId } = actor;
    await requireUnmerged(tx, actor.access, workspaceId, row.entity_id);
    await requireUnchanged(tx, workspaceId, row);
    const { locale, catalog, channel } = row;
    const target = {
      entityId: row.entity_id,
      attributeId: row.attribute_id,
      locale,
      catalog,
      channel
    };
    const writer = {
      workspaceId,
      actor: actor.userId,
      token: actor.token ?? null,
      changeSource: actor.source ?? UI_SOURCE,
      message: 'Applied the fix of an anomaly'
    };
    if (row.kind === AI_ANOMALY_KIND) {
      const { reason, model } = row.detail;
      const proposal = await storeProposal(tx, {
        id: randomUUID(),
        workspace_id: workspaceId,
        entity_id: row.entity_id,
        attribute_id: row.attribute_id,
        locale,
        catalog,
        channel,
        provider: BUILT_IN_AI_PROVIDER,
        model: model ?? '',
        value,
        input: {
          anomaly: { reason, flagged: row.value, related_attribute_id: row.related_attribute_id }
        },
        base_value: await shownValue(tx, workspaceId, target),
        source_asset_id: null,
        source_name: null,
        source_evidence: null,
        status: 'proposed',
        requested_by: actor.userId,
        created_at: new Date(),
        decided_by: null,
        decided_at: null
      });
      await reviewProposal(tx, writer, actor.access, proposal.id, 'accept');
      return;
    }
    const address = { ...target, source: UI_SOURCE };
    await setAsideOutranking(
      tx,
      writer,
      address,
      value,
      source =>
        new SuggestionStateError(`The value of '${source}' has precedence and would still be shown`)
    );
    await setValue(tx, writer, address, value);
  });

/** Submits the fixes of one record for approval. */
const proposeFixes = (db: DatabaseAdapter, actor: Actor, fixes: readonly Fix[]) =>
  db.core.transaction(async tx => {
    const { workspaceId } = actor;
    const entityId = fixes[0]!.row.entity_id;
    requireOnce(fixes);
    for (const { row } of fixes) await requireUnchanged(tx, workspaceId, row);
    for (const request of await tx.changeRequests.listOpen(workspaceId, [entityId])) {
      if (request.status !== 'pending') continue;
      const items = await tx.changeRequests.listItems(request.id);
      const waits = fixes.some(({ row, value }) =>
        items.some(
          item =>
            item.attribute_id === row.attribute_id &&
            sameScope(item, row) &&
            isDeepStrictEqual(item.value, value)
        )
      );
      if (waits) throw new SuggestionStateError('The fix is already waiting for approval');
    }
    const labels = new Map(
      (await tx.attributes.listAttributes(workspaceId, true)).map(a => [a.id, a.label])
    );
    const names = new Set(fixes.map(({ row }) => labels.get(row.attribute_id) ?? row.attribute_id));
    await createRequest(tx, actor, {
      entity_id: entityId,
      title: `Fix anomalies: ${[...names].join(', ')}`.slice(0, 200),
      items: fixes.map(({ row, value }) => ({
        attribute_id: row.attribute_id,
        locale: toApi(row.locale),
        catalog: toApi(row.catalog),
        channel: toApi(row.channel),
        value,
        // Once approved it still shows that it came from the model
        ...(row.kind === AI_ANOMALY_KIND
          ? { source: aiSource(BUILT_IN_AI_PROVIDER), raw_ref: row.detail.model ?? null }
          : {})
      })),
      submit: true
    });
  });

/** Runs the work and tells how it went; a refusal is a result, anything else is thrown. */
const attempt = async (
  ids: readonly string[],
  status: 'applied' | 'proposed',
  work: () => Promise<void>
): Promise<AnomalyApplyResult[]> => {
  try {
    await work();
    return ids.map(id => ({ id, status, error: null }));
  } catch (error) {
    const answer = suggestionHttpError(error);
    if (!(answer instanceof ORPCError)) throw error;
    return ids.map(id => ({ id, status: 'failed', error: answer.message }));
  }
};

/**
 * Applies the fixes of findings on values the user may change: saved at once, each its own change,
 * or proposed, one request for each record, where the change policy asks for that. One that is
 * refused leaves the others be.
 */
export const applyFixes = async (
  db: DatabaseAdapter,
  actor: Actor,
  ids: readonly string[],
  rows: readonly ListedAnomalyDb[],
  attributeGroups: ReadonlyMap<string, string[]>
): Promise<AnomalyApplyResult[]> => {
  const results: AnomalyApplyResult[] = [];
  const byId = new Map(rows.map(row => [row.id, row]));
  const direct: Fix[] = [];
  const proposed: Fix[] = [];
  for (const id of new Set(ids)) {
    const row = byId.get(id);
    const fix = row && visibleDetail(actor.access, row).fix;
    if (!row || !fix) {
      results.push({
        id,
        status: 'failed',
        error: row ? 'The finding has no fix' : 'The finding is no longer open'
      });
      continue;
    }
    const propose = mustPropose(actor.access, attributeGroups.get(row.attribute_id) ?? []);
    (propose ? proposed : direct).push({ row, value: fix.value });
  }
  for (const fix of direct) {
    results.push(...(await attempt([fix.row.id], 'applied', () => applyFix(db, actor, fix))));
  }
  for (const fixes of Map.groupBy(proposed, ({ row }) => row.entity_id).values()) {
    results.push(
      ...(await attempt(
        fixes.map(({ row }) => row.id),
        'proposed',
        () => proposeFixes(db, actor, fixes)
      ))
    );
  }
  return results;
};
