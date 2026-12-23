import type { RecurringRun } from '@hyllahq/api-types/recurringContract';
import type { DatabaseAdapter } from '../../db/database';
import type { PublicationData } from '../releases/db/releasesDatabase';
import type { RecurringDefinitionDb, RecurringRunDb } from './db/recurringDatabase';

/** What the plan of a release keeps as its error when a later run made a newer one. */
export const REPLACED = 'replaced';

/** How the release of a run stands. */
export const releaseRunStatus = ({
  state,
  error
}: Pick<PublicationData, 'state' | 'error'>): RecurringRun['status'] => {
  switch (state) {
    case 'waiting_approval':
      return 'waiting';
    case 'published':
    case 'partial':
      return state;
    case 'failed':
    case 'blocked':
      return 'failed';
    case 'cancelled':
      return error === REPLACED ? 'replaced' : 'cancelled';
    default:
      return 'publishing';
  }
};

/** The release a run made and its plan. */
export const releaseOfRun = async (
  db: DatabaseAdapter,
  definition: RecurringDefinitionDb,
  run: RecurringRunDb
) => {
  if (run.release_id === null || definition.channel_code === null) return null;
  const release = await db.releases.getSummary(
    definition.workspace_id,
    definition.channel_code,
    run.release_id
  );
  if (release === null || release.publication === null) return null;
  return { release, plan: JSON.parse(release.publication) as PublicationData };
};

export const toRecurringRun = async (
  db: DatabaseAdapter,
  definition: RecurringDefinitionDb,
  run: RecurringRunDb
): Promise<RecurringRun> => {
  const made = await releaseOfRun(db, definition, run);
  const status =
    run.outcome === 'released'
      ? made === null
        ? 'publishing'
        : releaseRunStatus(made.plan)
      : run.outcome;
  return {
    id: run.id,
    status,
    reason: run.reason ?? (status === 'failed' ? 'delivery' : null),
    release_id: run.release_id,
    version: run.version_number,
    matched: run.matched,
    sent: run.sent,
    held_back: run.held_back,
    created_at: run.created_at.toISOString()
  };
};
