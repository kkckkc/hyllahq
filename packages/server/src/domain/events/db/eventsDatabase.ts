import type { AuditEventDb } from '../../audit/db/auditDatabase';
import type { EntityChangeDb } from '../../history/db/historyDatabase';

/** A change set with everything recorded under it that the change feed is made from. */
export type ChangeSetEventsDb = {
  id: string;
  sequence: number;
  actor: string | null;
  token: string | null;
  job: string | null;
  source: string;
  message: string | null;
  created_at: Date;
  /** The record versions, by ordinal. */
  entity_changes: EntityChangeDb[];
  /** The audit events other than values, members and roles, by ordinal. */
  audit_events: AuditEventDb[];
};

export type EventsDatabase = {
  /**
   * Change sets after a sequence, oldest first. Sequences are taken under a lock that is held until
   * commit, so a change set never appears later behind one already read.
   */
  listChangeSetsAfter(
    workspaceId: string,
    after: number,
    limit: number
  ): Promise<ChangeSetEventsDb[]>;
  /** The latest sequence of the workspace, 0 when nothing has changed yet. */
  headSequence(workspaceId: string): Promise<number>;
};

/** Audit kinds that the feed does not read from the audit log. */
export const AUDIT_KINDS_NOT_IN_FEED = ['value', 'member', 'role', 'change_policy'] as const;
