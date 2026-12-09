import { auditContract, type AuditEntry } from '@hyllahq/api-types/auditContract';
import { implement } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { requireCapability } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { requireWorkspace } from '../../utils/orpcHelpers';
import type { AuditEntryDb } from './db/auditDatabase';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(auditContract).$context<Context>();

const toEntry = (entry: AuditEntryDb): AuditEntry => ({
  sequence: entry.sequence,
  ordinal: entry.ordinal,
  created_at: entry.created_at.toISOString(),
  actor: entry.actor,
  source: entry.source,
  message: entry.message,
  target_kind: entry.target_kind,
  target_id: entry.target_id,
  target_label: entry.target_label,
  action: entry.action,
  schema_version: entry.schema_version,
  entity_id: entry.entity_id,
  old_value: entry.old_value,
  new_value: entry.new_value
});

/** An unparseable date is ignored rather than failing the whole search. */
const toDate = (iso: string | undefined) => {
  const date = iso === undefined ? undefined : new Date(iso);
  return date && !Number.isNaN(date.getTime()) ? date : undefined;
};

const router = base.router({
  audit: {
    list: base.audit.list
      .use(requireCapability('audit.view'))
      .handler(async ({ context, input }) => {
        await requireWorkspace(context.db, input.workspace);
        const { items, total } = await context.db.audit.listEntries({
          workspaceId: input.workspace,
          q: input.q?.trim() || undefined,
          kind: input.kind,
          action: input.action,
          actor: input.actor,
          targetId: input.target_id,
          entityId: input.entity_id,
          from: toDate(input.from),
          to: toDate(input.to),
          limit: input.limit,
          offset: input.offset
        });
        return { items: items.map(toEntry), total };
      })
  }
});

export const createAuditHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({ db, event: event as AuthenticatedEvent }));
