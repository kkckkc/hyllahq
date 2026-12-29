import type { Access } from '@hyllahq/api-types/permissions';
import {
  RULE_PREVIEW_SAMPLE,
  RULE_PREVIEW_SCAN,
  type RulePreview,
  type RuleTotals
} from '@hyllahq/api-types/rulesContract';
import { unscoped } from '@hyllahq/api-types/valuesContract';
import { MODEL_READS, withCachedReads } from '../../db/cachedReads';
import type { DatabaseAdapter } from '../../db/database';
import { recordNames } from '../bulkActions/runRecords';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import { sentToChannel } from '../readiness/readinessService';
import { readValues } from '../values/valueService';
import { entitiesAtLevel } from '../variants/flattenExport';
import { valueReachOf } from '../workspace/recordAccess';
import { BUDGET_MS, countTrees, recordsToCount } from './countTrees';
import type { RuleDb } from './db/rulesDatabase';
import { type Check, checkOf, judge, judgedLocales, mayKnow } from './ruleChecks';
import { familyMayMatch } from './ruleConditions';
import { familiesAskedFor } from './ruleFamilies';
import { parentsFirst } from './ruleTrial';

type Preview = Omit<RulePreview, 'problem' | 'action_problems'>;
type Totals = Omit<RuleTotals, 'problem' | 'action_problems'>;
type Place = { locale: string; channel: string; catalog: string };
type Failure = RulePreview['records'][number]['failures'][number];

/** How many records a preview judges before it looks whether it has enough */
const CHUNK = 25;

/** A check to try, saved or not, with the channels it is for. */
const startCheck = async (adapter: DatabaseAdapter, access: Access, rule: RuleDb) => {
  const db = withCachedReads(adapter, MODEL_READS);
  const workspace = rule.workspace_id;
  const check = checkOf(
    rule,
    await db.attributes.listAttributes(workspace, true),
    await familiesAskedFor(db, workspace, [rule])
  );
  if (check === null) throw new Error('A check with a problem cannot be tried');
  const enabled = new Set(
    (await db.locales.listLocales(workspace)).filter(one => one.enabled).map(({ code }) => code)
  );
  const channels = await Promise.all(
    (await db.locales.listChannels(workspace))
      .filter(({ code }) => check.channels.includes(code))
      .map(async channel => {
        const locales = channel.locale_codes.filter(code => enabled.has(code)).toSorted();
        const targets = await db.deliveries.listTargets(workspace, channel.code);
        return {
          channel,
          locales: judgedLocales(check, locales),
          targets: new Set(targets.map(({ id }) => id))
        };
      })
  );
  return { db, workspace, check, channels, reachOf: await valueReachOf(db, access, workspace) };
};

type CheckTrial = Awaited<ReturnType<typeof startCheck>>;

/** The records each channel is sent at its level. Give it whole variant trees. */
const sentPerChannel = ({ channels }: CheckTrial, records: readonly EntityDb[]) =>
  channels.map(
    ({ channel }) =>
      new Set(
        entitiesAtLevel(records, channel.syndication_level ?? 0).map(({ entity }) => entity.id)
      )
  );

type Judged = {
  /** Null when it depends on values the user cannot read */
  applies: boolean | null;
  restricted: boolean;
  unmet: { condition: number; place: Place }[];
  failures: Failure[];
};

const placeOf = (check: Check, locale: string, channel: string): Place => ({
  locale: check.localized ? locale : unscoped,
  channel,
  catalog: unscoped
});

/** Judges the records in every channel they are sent to, as far as the user can read them. */
const judgeRecords = async (
  { db, workspace, check, channels, reachOf }: CheckTrial,
  records: readonly EntityDb[],
  sent: readonly ReadonlySet<string>[]
): Promise<Map<string, Judged>> => {
  const result = new Map<string, Judged>(
    records.map(({ id }) => [id, { applies: false, restricted: false, unmet: [], failures: [] }])
  );
  const known = new Set<string>();
  const about = records.filter(({ entity_type_id }) => entity_type_id === check.entity_type_id);
  for (const [index, { channel, locales }] of channels.entries()) {
    const ids = about.flatMap(({ id }) => (sent[index]!.has(id) ? [id] : []));
    if (ids.length === 0) continue;
    const held = new Set((await sentToChannel(db, workspace, channel, ids)).map(({ id }) => id));
    for (const record of about) {
      if (!held.has(record.id)) continue;
      const judged = result.get(record.id)!;
      const reach = await reachOf(record.id);
      for (const locale of locales) {
        const scope = { locale, channel: channel.code };
        const values = await readValues(db, workspace, record.id, scope);
        if (!mayKnow(check, locale, values, reach)) {
          judged.restricted = true;
          continue;
        }
        known.add(record.id);
        const { applies, unmet, failed } = judge(check, record, values);
        const place = placeOf(check, locale, channel.code);
        judged.applies ||= applies;
        judged.unmet.push(...unmet.map(condition => ({ condition, place })));
        if (failed.length > 0) judged.failures.push({ ...place, conditions: failed, live: false });
      }
    }
  }
  for (const [id, judged] of result) {
    if (judged.restricted && !known.has(id)) judged.applies = null;
  }

  const failing = [...result].flatMap(([id, { failures }]) => (failures.length > 0 ? [id] : []));
  if (failing.length === 0) return result;
  const listed = Map.groupBy(
    (await db.listings.listingsOf(workspace, failing)).filter(one => one.delisted_at === null),
    ({ entity_id }) => entity_id
  );
  for (const id of failing) {
    for (const failure of result.get(id)!.failures) {
      const { targets } = channels.find(({ channel }) => channel.code === failure.channel)!;
      failure.live = (listed.get(id) ?? []).some(({ target_id }) => targets.has(target_id));
    }
  }
  return result;
};

/**
 * The first records that fail the check, or how those asked for do. Nothing is saved. Give it a
 * rule without problems.
 */
export const previewCheck = async (
  db: DatabaseAdapter,
  access: Access,
  rule: RuleDb,
  ids: readonly string[] | undefined
): Promise<Preview> => {
  const trial = await startCheck(db, access, rule);
  const { all, counted } = await recordsToCount(db, access, rule);
  const sent = sentPerChannel(trial, all);
  const candidates = parentsFirst(
    all.filter(({ id, family_id }) =>
      ids === undefined
        ? counted.has(id) &&
          sent.some(records => records.has(id)) &&
          familyMayMatch(rule.definition.record_filter, family_id)
        : counted.has(id) && ids.includes(id)
    ),
    all
  );
  const found: { id: string; judged: Judged }[] = [];
  let restricted = false;
  let looked = 0;
  while (
    looked < candidates.length &&
    (ids !== undefined || (looked < RULE_PREVIEW_SCAN && found.length < RULE_PREVIEW_SAMPLE))
  ) {
    const chunk = candidates.slice(looked, looked + CHUNK);
    looked += chunk.length;
    for (const [id, judged] of await judgeRecords(trial, chunk, sent)) {
      restricted ||= judged.restricted;
      if (ids !== undefined || judged.failures.length > 0) found.push({ id, judged });
    }
  }
  const records = ids === undefined ? found.slice(0, RULE_PREVIEW_SAMPLE) : found;
  const nameOf = await recordNames(
    db,
    access,
    rule.workspace_id,
    records.map(({ id }) => id)
  );
  return {
    truncated: found.length < RULE_PREVIEW_SAMPLE && looked < candidates.length,
    restricted,
    records: records.map(({ id, judged: { applies, unmet, failures } }) => ({
      entity_id: id,
      name: nameOf(id),
      matches: applies,
      unmet: [...Map.groupBy(unmet, ({ condition }) => condition)]
        .toSorted(([a], [b]) => a - b)
        .map(([condition, places]) => ({ condition, places: places.map(({ place }) => place) })),
      changes: [],
      errors: [],
      skipped: [],
      failures
    }))
  };
};

/**
 * Counts how many of the records the user can see fail the check, and how many of those a delivery
 * target holds, a part at a time as `ruleTotals`. Give it a rule without problems.
 */
export const checkTotals = async (
  db: DatabaseAdapter,
  access: Access,
  rule: RuleDb,
  after: string | undefined,
  budgetMs = BUDGET_MS
): Promise<Totals> => {
  const trial = await startCheck(db, access, rule);
  const records = await recordsToCount(db, access, rule);
  const { counted } = records;
  const totals = { restricted: false, matched: 0, failing: 0, failing_live: 0 };
  const { done, next } = await countTrees(
    records,
    { after, budgetMs },
    ({ family_id }) => familyMayMatch(rule.definition.record_filter, family_id),
    async trees => {
      const judged = await judgeRecords(
        trial,
        trees.filter(({ id }) => counted.has(id)),
        sentPerChannel(trial, trees)
      );
      for (const { applies, restricted, failures } of judged.values()) {
        totals.restricted ||= restricted;
        if (applies) totals.matched++;
        if (failures.length > 0) totals.failing++;
        if (failures.some(({ live }) => live)) totals.failing_live++;
      }
    }
  );
  return {
    ...totals,
    total: counted.size,
    done,
    next,
    set: 0,
    removed: 0,
    errors: 0,
    skipped: [],
    unpaired: [],
    unpaired_truncated: false
  };
};
