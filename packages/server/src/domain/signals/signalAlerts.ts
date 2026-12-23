import { randomUUID } from 'node:crypto';
import type { SignalAlertCondition } from '@hyllahq/api-types/signalAlertsContract';
import { authorizeSomewhere } from '@hyllahq/api-types/permissions';
import { isHigherWorse, type SignalKind } from '@hyllahq/api-types/signalsContract';
import type { DatabaseAdapter } from '../../db/database';
import { english } from '../../i18n/translator';
import { createLogger } from '../../utils/logger';
import { type NotificationParams, notificationText } from '../notifications/notificationParams';
import { notify } from '../notifications/notify';
import { readTitles } from '../variants/variantTree';
import { toAccess } from '../workspace/access';
import { rightOnRecord, valueReachesOf } from '../workspace/recordAccess';
import type { SignalAlertRuleDb, SignalAlertStateDb } from './db/signalAlertsDatabase';
import type { ChannelSignalDb } from './db/signalsDatabase';

const logger = createLogger('signal-alerts');

/** Up to this many records in a rule are told about one by one; more are told about together. */
export const SIGNAL_ALERT_GROUP_FROM = 6;

/** Allows for the rounding of decimals, so that 4 to 3.6 is a drop of 10%. */
const TOLERANCE = 1e-9;

/**
 * Whether a signal is a problem under a condition: on the worse side of a threshold, so much worse
 * than the reference, or a status. Without a reference there is no change to judge.
 */
export const isInProblem = (
  kind: SignalKind,
  condition: SignalAlertCondition,
  value: number | string,
  reference: number | null = null
) => {
  if (condition.type === 'statuses') {
    return typeof value === 'string' && (condition.statuses as string[]).includes(value);
  }
  if (typeof value !== 'number') return false;
  if (condition.type === 'threshold') {
    return isHigherWorse(kind) ? value > condition.value : value < condition.value;
  }
  if (reference === null) return false;
  const worsened = isHigherWorse(kind) ? value - reference : reference - value;
  const limit =
    condition.type === 'drop_places' ? condition.places : (reference * condition.percent) / 100;
  return worsened > 0 && worsened >= limit - TOLERANCE;
};

const signalValueOf = (signal: ChannelSignalDb) => (signal.value_number ?? signal.value_text)!;

const isRelative = (condition: SignalAlertCondition) =>
  condition.type === 'drop_percent' || condition.type === 'drop_places';

/** A record that came into the problem, with the value before when the rule is about a change. */
type Crossing = { rule: SignalAlertRuleDb; signal: ChannelSignalDb; previous: number | null };

/**
 * Judges the records of a report against the rules of the channel and tells those chosen about
 * each that has newly crossed into a problem. What was judged is saved, so that a record that stays
 * in the problem is not told about again, only one that has recovered and crossed anew. Runs in
 * the transaction of the report.
 */
export const evaluateSignalAlerts = async (
  db: DatabaseAdapter,
  workspaceId: string,
  channel: string,
  reported: readonly ChannelSignalDb[],
  now = new Date()
) => {
  const rules = (await db.signalAlerts.listAlertRules(workspaceId, channel)).filter(
    rule => rule.enabled
  );
  if (rules.length === 0) return;

  // The latest signal of each record, market and kind, which a report of an older day leaves be
  const candidates = new Map<string, ChannelSignalDb>();
  for (const signal of reported) {
    if (!rules.some(rule => rule.kind === signal.kind)) continue;
    candidates.set(JSON.stringify([signal.entity_id, signal.locale, signal.kind]), signal);
  }
  const latest: { signal: ChannelSignalDb; previous: number | null }[] = [];
  for (const signal of candidates.values()) {
    const { items } = await db.signals.listSignals(
      workspaceId,
      signal.entity_id,
      { channelCode: channel, locale: signal.locale, kind: signal.kind },
      { limit: 2, offset: 0 }
    );
    if (items[0]) latest.push({ signal: items[0], previous: items[1]?.value_number ?? null });
  }

  const states = new Map(
    (
      await db.signalAlerts.listAlertStates(
        rules.map(rule => rule.id),
        [...new Set(latest.map(({ signal }) => signal.entity_id))]
      )
    ).map(state => [JSON.stringify([state.rule_id, state.entity_id, state.locale]), state])
  );

  const saved: SignalAlertStateDb[] = [];
  const crossings: Crossing[] = [];
  for (const rule of rules) {
    for (const { signal, previous } of latest) {
      if (signal.kind !== rule.kind) continue;
      if (rule.locale !== null && rule.locale !== signal.locale) continue;
      const before = states.get(JSON.stringify([rule.id, signal.entity_id, signal.locale]));
      // In the problem it is measured against the value before it, so that staying low is no recovery
      const reference = isRelative(rule.condition)
        ? ((before?.breached ? before.baseline : null) ?? previous)
        : null;
      const breached = isInProblem(rule.kind, rule.condition, signalValueOf(signal), reference);
      const baseline = breached ? reference : null;
      if (
        before?.breached === breached &&
        before.date === signal.date &&
        before.baseline === baseline
      ) {
        continue;
      }
      saved.push({
        rule_id: rule.id,
        entity_id: signal.entity_id,
        locale: signal.locale,
        breached,
        baseline,
        date: signal.date
      });
      if (breached && !before?.breached) crossings.push({ rule, signal, previous: reference });
    }
  }
  await db.signalAlerts.saveAlertStates(saved);

  const name = (await db.locales.getChannel(workspaceId, channel))?.label ?? channel;
  for (const rule of rules) {
    const own = crossings.filter(crossing => crossing.rule.id === rule.id);
    if (own.length === 0) continue;
    for (const userId of rule.user_ids) {
      try {
        await tell(db, workspaceId, name, channel, userId, own, now);
      } catch (error) {
        // One who cannot be told must not keep the report from being stored
        logger.error(`Could not tell user ${userId} about signals in ${channel}`, error);
      }
    }
  }
};

const tell = async (
  db: DatabaseAdapter,
  workspaceId: string,
  channelName: string,
  channel: string,
  userId: string,
  crossings: readonly Crossing[],
  now: Date
) => {
  const user = await db.auth.getUser(userId);
  if (!user?.is_active) return;
  const access = toAccess(user, await db.workspaces.listUserGrants(userId, workspaceId));
  if (!authorizeSomewhere(access, 'data.view')) return;

  const visible: Crossing[] = [];
  for (const crossing of crossings) {
    const right = await rightOnRecord(
      db,
      access,
      workspaceId,
      crossing.signal.entity_id,
      'data.view'
    );
    if (right === 'allowed') visible.push(crossing);
  }
  if (visible.length === 0) return;

  const grouped = visible.length >= SIGNAL_ALERT_GROUP_FROM;
  for (const crossing of grouped ? [visible[0]!] : visible) {
    const { rule, signal, previous } = crossing;
    const reach = await valueReachesOf(db, access, workspaceId, [signal.entity_id]);
    const title = (await readTitles(db, workspaceId, [signal.entity_id], reach)).get(
      signal.entity_id
    );
    const params: NotificationParams = {
      type: 'signal.alert',
      record: title ?? signal.entity_id,
      channel: channelName,
      kind: signal.kind,
      value: signalValueOf(signal),
      ...(previous === null ? {} : { previous }),
      count: grouped ? visible.length : 1
    };
    await notify(db, {
      id: randomUUID(),
      workspace_id: workspaceId,
      user_id: userId,
      kind: 'signal.alert',
      asset_id: null,
      change_request_id: null,
      view_id: null,
      job_run_id: null,
      release_channel: channel,
      entity_id: signal.entity_id,
      ...notificationText(params, english),
      params,
      // Once for each time a record crosses; it can only cross again after the date it recovered
      dedupe_key: grouped
        ? `signal.alert:${rule.id}:*:${signal.date}:${signal.entity_id}`
        : `signal.alert:${rule.id}:${signal.entity_id}:${signal.locale}:${signal.date}`,
      read_at: null,
      created_at: now
    });
  }
};
