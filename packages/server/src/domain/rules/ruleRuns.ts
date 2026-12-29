import { authorize, type Access } from '@hyllahq/api-types/permissions';
import type { RuleActivity, RuleRunError } from '@hyllahq/api-types/rulesContract';
import type { DatabaseAdapter } from '../../db/database';
import { recordNames } from '../bulkActions/runRecords';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import { valueReachesOf, visibleTo } from '../workspace/recordAccess';
import type { StoredRuleDb } from './db/rulesDatabase';
import { familiesAskedFor } from './ruleFamilies';
import { isReadable } from './ruleTrial';
import { addressKey, ruleSource, unitsOfRule } from './ruleUnits';

export const isUnfinished = (status: string | undefined) =>
  status === 'queued' || status === 'running';

/** How the last run of the rule went, or how far it has come. */
export const lastRunOf = async (
  db: DatabaseAdapter,
  { last_run }: StoredRuleDb
): Promise<RuleActivity['last_run']> => {
  if (last_run === null) return null;
  const { run_id, failed } = last_run;
  const at = last_run.at.toISOString();
  if (failed !== null) return { status: 'succeeded', at, failed, progress: null };
  // One that is gone without having ended did not succeed
  const run = await db.jobs.getRun(run_id);
  const status = run?.status ?? 'failed';
  const progress =
    run && isUnfinished(status) ? { total: run.progress_total, done: run.progress_done } : null;
  return { status, at, failed: null, progress };
};

/** How many values each rule holds, and how its last run went. */
export const ruleActivity = async (
  db: DatabaseAdapter,
  workspace: string
): Promise<RuleActivity[]> => {
  const rules = await db.rules.listRules(workspace);
  const counts = await db.values.countBySource(
    workspace,
    rules.map(({ code }) => ruleSource(code))
  );
  return Promise.all(
    rules.map(async rule => ({
      rule_id: rule.id,
      values: counts.get(ruleSource(rule.code)) ?? 0,
      last_run: await lastRunOf(db, rule)
    }))
  );
};

/** A page of what the last run of the rule could not work out, as far as the user may know. */
export const ruleRunErrors = async (
  db: DatabaseAdapter,
  access: Access,
  rule: StoredRuleDb,
  { after, limit }: { after: number; limit: number }
): Promise<{
  items: RuleRunError[];
  next: number | null;
  restricted: boolean;
}> => {
  if (rule.last_run === null) return { items: [], next: null, restricted: false };
  const workspace = rule.workspace_id;
  const rows = await db.jobs.listRecordErrors(rule.last_run.run_id, after, limit + 1);
  const page = rows.slice(0, limit);
  const ids = [...new Set(page.flatMap(({ entity_id }) => entity_id ?? []))];
  const records = (await Promise.all(ids.map(id => db.entities.getEntity(workspace, id)))).filter(
    (entity): entity is EntityDb => entity !== null
  );
  const existing = new Set(records.map(({ id }) => id));
  const visible = new Set((await visibleTo(db, access, records)).map(({ id }) => id));
  const reachOf = await valueReachesOf(db, access, workspace, [...visible]);
  const nameOf = await recordNames(db, access, workspace, [...visible]);
  const units = new Map(
    unitsOfRule(
      rule,
      await db.attributes.listAttributes(workspace, true),
      await familiesAskedFor(db, workspace, [rule])
    ).map(unit => [addressKey(unit.target), unit])
  );

  let restricted = false;
  const items: RuleRunError[] = [];
  for (const { seq, entity_id, field, code, message } of page) {
    if (entity_id === null || !existing.has(entity_id)) continue;
    // The catalog is only there when there is one
    const [attributeId = null, locale = null, channel = null, catalog = ''] =
      field?.split(':') ?? [];
    const unit =
      attributeId === null || locale === null || channel === null
        ? undefined
        : units.get(addressKey({ attributeId, locale, channel, catalog }));
    // What the rule read then is not known once it no longer writes there
    const readable = unit ? isReadable(unit, reachOf(entity_id)) : authorize(access, 'data.view');
    if (!visible.has(entity_id) || !readable) {
      restricted = true;
      continue;
    }
    items.push({
      seq,
      entity_id,
      name: nameOf(entity_id),
      attribute_id: attributeId,
      locale,
      channel,
      catalog: channel === null ? null : catalog,
      code,
      message
    });
  }
  return {
    items,
    next: rows.length > limit ? page.at(-1)!.seq : null,
    restricted
  };
};
