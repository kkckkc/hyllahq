import { randomUUID } from 'node:crypto';
import type { DatabaseAdapter } from '../../db/database';
import { AUDIT_KINDS, type AuditAction, type AuditKind } from './db/auditDatabase';

export type AuditInput = {
  kind: AuditKind;
  targetId: string;
  label?: string | null;
  action: AuditAction;
  entityId?: string | null;
  old?: unknown;
  new?: unknown;
};

export type AuditContext = {
  workspaceId: string;
  actor?: string | null;
  source?: string;
  message?: string | null;
};

const SCHEMA_KINDS: ReadonlySet<AuditKind> = new Set(
  AUDIT_KINDS.filter(
    kind => kind !== 'entity' && kind !== 'value' && kind !== 'member' && kind !== 'role'
  )
);

/**
 * Records changes in one change set, so that they share a sequence, an actor and a time. Call it
 * with the adapter of the transaction that makes the change, so the log never disagrees with the
 * data. Schema events get the next schema version of their target.
 */
export const recordAudit = async (
  db: DatabaseAdapter,
  context: AuditContext,
  inputs: AuditInput[]
) => {
  if (inputs.length === 0) return;
  const changeSetId = randomUUID();
  await db.values.createChangeSet({
    id: changeSetId,
    workspace_id: context.workspaceId,
    sequence: await db.values.nextSequence(context.workspaceId),
    actor: context.actor ?? null,
    source: context.source ?? 'ui',
    message: context.message ?? null,
    created_at: new Date()
  });

  const pending = new Map<string, number>();
  const events = [];
  for (const [ordinal, input] of inputs.entries()) {
    let schemaVersion: number | null = null;
    if (SCHEMA_KINDS.has(input.kind)) {
      const key = `${input.kind}\u0000${input.targetId}`;
      schemaVersion =
        pending.get(key) ??
        (await db.audit.nextSchemaVersion(context.workspaceId, input.kind, input.targetId));
      pending.set(key, schemaVersion + 1);
    }
    events.push({
      change_set_id: changeSetId,
      ordinal,
      workspace_id: context.workspaceId,
      target_kind: input.kind,
      target_id: input.targetId,
      target_label: input.label ?? null,
      action: input.action,
      schema_version: schemaVersion,
      entity_id: input.entityId ?? null,
      old_value: input.old ?? null,
      new_value: input.new ?? null
    });
  }
  await db.audit.insertEvents(events);
};

/** A definition as it is logged: without ids of the workspace and without timestamps. */
export const snapshot = <T extends object>(row: T, extra: Record<string, unknown> = {}) => {
  const {
    workspace_id: _workspace,
    created_at: _created,
    updated_at: _updated,
    ...rest
  } = row as T & { workspace_id?: unknown; created_at?: unknown; updated_at?: unknown };
  return { ...rest, ...extra };
};
