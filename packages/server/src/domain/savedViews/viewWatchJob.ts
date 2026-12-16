import { notify } from '../notifications/notify';
import { english } from '../../i18n/translator';
import { type NotificationParams, notificationText } from '../notifications/notificationParams';
import { authorizeSomewhere } from '@hyllahq/api-types/permissions';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import { createLogger } from '../../utils/logger';
import type { AnyJobDefinition } from '../jobs/jobDefinition';
import type { SystemSchedule } from '../jobs/scheduling';
import { toAccess } from '../workspace/access';
import type { WatchKey } from './db/savedViewsDatabase';
import { viewMatches } from './viewMatches';

const logger = createLogger('view-watches');

export const VIEW_WATCH_JOB_TYPE = 'saved-views.check-watches';

export const viewWatchSchedule: SystemSchedule = {
  name: 'check-view-watches',
  jobType: VIEW_WATCH_JOB_TYPE,
  recurrence: { type: 'interval', minutes: 15 }
};

/** How many records entered and left between two lists of matches. */
const difference = (before: readonly string[], after: readonly string[]) => {
  const had = new Set(before);
  const added = after.filter(id => !had.has(id)).length;
  return { added, removed: had.size - (after.length - added) };
};

/** Returns whether the watcher was notified. */
const checkWatch = async (
  db: DatabaseAdapter,
  { workspace_id, view_id, user_id }: WatchKey,
  now: Date
) => {
  const view = await db.savedViews.getView(workspace_id, view_id);
  const watch = await db.savedViews.getWatch(view_id, user_id);
  if (view === null || watch === null) return false;
  if (view.visibility === 'private' && view.user_id !== user_id) return false;
  const user = await db.auth.getUser(user_id);
  if (!user?.is_active) return false;
  const access = toAccess(user, await db.workspaces.listUserGrants(user_id, workspace_id));
  if (!authorizeSomewhere(access, 'data.view')) return false;
  const matches = await viewMatches(db, access, view);
  if (matches === null) return false;

  const next = { view_id, user_id, match_ids: matches, checked_at: now };
  if (watch.match_ids === null) {
    await db.savedViews.updateWatch(next, watch.checked_at);
    return false;
  }
  const change = difference(watch.match_ids, matches);
  if (change.added === 0 && change.removed === 0) return false;
  const params: NotificationParams = {
    type: 'view.changed',
    view: view.name,
    ...change,
    total: matches.length
  };
  return db.core.transaction(async tx => {
    // Someone else checked it, or the view changed, since the matches were read
    if (!(await tx.savedViews.updateWatch(next, watch.checked_at))) return false;
    return notify(tx, {
      id: randomUUID(),
      workspace_id,
      user_id,
      kind: 'view.changed',
      asset_id: null,
      change_request_id: null,
      view_id,
      job_run_id: null,
      ...notificationText(params, english),
      params,
      dedupe_key: `view.changed:${view_id}:${watch.checked_at.toISOString()}`,
      read_at: null,
      created_at: now
    });
  });
};

/**
 * Runs every watched view as its watcher and tells them when records entered or left it. What
 * was matched last is saved with the notification, so running it again adds nothing.
 */
export const checkViewWatches = async (db: DatabaseAdapter, now = new Date()) => {
  let notified = 0;
  let failed = 0;
  for (const key of await db.savedViews.listWatches()) {
    try {
      if (await checkWatch(db, key, now)) notified += 1;
    } catch (error) {
      // One view that cannot be run must not keep the others from being checked
      failed += 1;
      logger.error(`Could not check view ${key.view_id} for user ${key.user_id}`, error);
    }
  }
  return { notified, failed };
};

export const createViewWatchJob = (db: DatabaseAdapter): AnyJobDefinition => ({
  type: VIEW_WATCH_JOB_TYPE,
  payloadSchema: z.object({}),
  handler: async () => checkViewWatches(db)
});
