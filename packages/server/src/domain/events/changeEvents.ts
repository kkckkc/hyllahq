import type { ChangeEvent, EventChange } from '@hyllahq/api-types/eventsContract';
import type { AuditEventDb } from '../audit/db/auditDatabase';
import { netChanges, parseValueTargetKey } from '../history/historyService';
import type { ChangeSetEventsDb } from './db/eventsDatabase';

/**
 * An event with what deciding who may see it needs: the record it is about and, for a record that
 * is gone, the catalogs it was logged in.
 */
export type BuiltEvent = {
  event: ChangeEvent;
  entityId: string | null;
  loggedCatalogs: string[] | null;
};

/** How a stored scope reads in an event: `*` for a value without a locale or channel. */
const scope = (stored: string) => (stored === '' ? '*' : stored);

/** An action as the past tense that ends an event type, as in `attribute.updated`. */
const PAST: Record<AuditEventDb['action'], string> = {
  create: 'created',
  update: 'updated',
  delete: 'deleted',
  move: 'moved',
  migrate: 'migrated',
  merge: 'merged'
};

const recordType = (action: AuditEventDb['action'] | undefined) =>
  action === 'create'
    ? 'record.created'
    : action === 'delete' || action === 'merge'
      ? 'record.deleted'
      : 'record.updated';

/** An event of a change set before it is numbered, in the order of what it is made from. */
type Pending = Omit<BuiltEvent, 'event'> &
  Pick<ChangeEvent, 'topic' | 'type' | 'subject' | 'changes'> & {
    order: number;
  };

const catalogsOf = (state: unknown): string[] | null => {
  const codes = (state as { catalog_codes?: unknown } | null)?.catalog_codes;
  return Array.isArray(codes) ? (codes as string[]) : null;
};

/** The entity events of a change set, merged per record: a create or delete wins over an update. */
const entityActions = (audit: AuditEventDb[]) => {
  const actions = new Map<string, { action: AuditEventDb['action']; event: AuditEventDb }>();
  for (const event of audit) {
    if (event.target_kind !== 'entity') continue;
    const known = actions.get(event.target_id);
    if (!known || ['create', 'delete', 'merge'].includes(event.action)) {
      actions.set(event.target_id, { action: event.action, event });
    }
  }
  return actions;
};

/**
 * Turns change sets into events, in order. Per change set and record there is one record event
 * (created, updated or deleted, with its field, catalog, relation, category and identifier
 * changes) and one event with its value changes; every definition that changed is an event of its
 * own. Changes that cancel out within a change set are left out, as are conflict decisions,
 * which change no data.
 */
export const buildEvents = (sets: readonly ChangeSetEventsDb[]): BuiltEvent[] => {
  const built: BuiltEvent[] = [];
  for (const set of sets) {
    const pending: Pending[] = [];

    const byEntity = new Map<
      string,
      { order: number; changes: ChangeSetEventsDb['entity_changes'] }
    >();
    for (const change of set.entity_changes) {
      const entry = byEntity.get(change.entity_id) ?? {
        order: change.ordinal,
        changes: []
      };
      entry.changes.push(change);
      byEntity.set(change.entity_id, entry);
    }
    const actions = entityActions(set.audit_events);
    for (const [entityId, { event }] of actions) {
      if (!byEntity.has(entityId)) byEntity.set(entityId, { order: event.ordinal, changes: [] });
    }

    for (const [entityId, { order, changes }] of byEntity) {
      const logged = actions.get(entityId);
      const net = netChanges(changes);
      const subject = {
        kind: 'record',
        id: entityId,
        label: logged?.event.target_label ?? null
      };
      const loggedCatalogs =
        catalogsOf(logged?.event.old_value) ?? catalogsOf(logged?.event.new_value);
      const recordChanges = net.filter(
        change => change.kind !== 'value' && change.kind !== 'conflict'
      );
      const valueChanges = net.filter(change => change.kind === 'value');
      const action = logged?.action;
      if (
        (action !== undefined && action !== 'update' && action !== 'move') ||
        recordChanges.length > 0
      ) {
        pending.push({
          order,
          topic: 'records',
          entityId,
          loggedCatalogs,
          type: recordType(action),
          subject,
          changes: recordChanges.map(change => ({
            kind: change.kind,
            target_key: change.target_key,
            old_value: change.old,
            new_value: change.new
          }))
        });
      }
      if (valueChanges.length > 0) {
        // Right after the record event, which a new record's values must not come before
        pending.push({
          order: order + 0.5,
          topic: 'values',
          entityId,
          loggedCatalogs,
          type: 'record.values_changed',
          subject,
          changes: valueChanges.map((change): EventChange => {
            const target = parseValueTargetKey(change.target_key);
            return {
              kind: 'value',
              target_key: change.target_key,
              old_value: change.old,
              new_value: change.new,
              attribute: target.attributeId,
              locale: scope(target.locale),
              channel: scope(target.channel),
              value_source: target.source
            };
          })
        });
      }
    }

    for (const event of set.audit_events) {
      if (event.target_kind === 'entity') continue;
      pending.push({
        order: event.ordinal,
        topic: 'configuration',
        entityId: null,
        loggedCatalogs: null,
        type: `${event.target_kind}.${PAST[event.action]}`,
        subject: {
          kind: event.target_kind,
          id: event.target_id,
          label: event.target_label
        },
        changes: [
          {
            kind: 'definition',
            target_key: event.target_id,
            old_value: event.old_value ?? null,
            new_value: event.new_value ?? null
          }
        ]
      });
    }

    pending.sort((a, b) => a.order - b.order);
    pending.forEach(
      ({ order: _order, entityId, loggedCatalogs, topic, type, subject, changes }, n) => {
        built.push({
          entityId,
          loggedCatalogs,
          event: {
            id: `${set.sequence}.${n}`,
            sequence: set.sequence,
            topic,
            type,
            occurred_at: set.created_at.toISOString(),
            actor: set.actor,
            token: set.token,
            job: set.job,
            source: set.source,
            message: set.message,
            subject,
            changes
          }
        });
      }
    );
  }
  return built;
};
