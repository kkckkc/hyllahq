import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { DatabaseAdapter } from '../../../db/database';
import { english } from '../../../i18n/translator';
import type { AnyJobDefinition } from '../../jobs/jobDefinition';
import { PermanentJobError } from '../../jobs/jobRetry';
import type { SystemSchedule } from '../../jobs/scheduling';
import { type NotificationParams, notificationText } from '../../notifications/notificationParams';
import { notify } from '../../notifications/notify';
import { TaxonomyFileError } from './parsedTaxonomy';
import { readTaxonomy } from './readTaxonomy';
import { fetchGoogleTaxonomy } from './taxonomyImportJob';

export const TAXONOMY_CHECK_JOB_TYPE = 'taxonomy.check';

/** Switched off, like any schedule, on the System jobs page under Settings. */
export const taxonomyCheckSchedule: SystemSchedule = {
  name: 'check-google-taxonomy',
  jobType: TAXONOMY_CHECK_JOB_TYPE,
  recurrence: { type: 'daily', timeUtc: '05:30' }
};

/** The people who can import into the workspace, administrators without a role in it included. */
const importersOf = async (db: DatabaseAdapter, workspaceId: string) => {
  const editors = new Set(
    (await db.workspaces.listMemberGrants(workspaceId))
      .filter(grant => grant.capabilities.includes('schema.edit'))
      .map(grant => grant.user_id)
  );
  return (await db.auth.listUsers())
    .filter(user => user.kind === 'person' && user.is_active)
    .filter(user => user.is_admin || editors.has(user.id))
    .map(user => user.id);
};

const readVersion = (bytes: Uint8Array) => {
  let version: string | null;
  try {
    version = readTaxonomy('google', bytes).parsed.version;
  } catch (error) {
    if (error instanceof TaxonomyFileError) throw new PermanentJobError(error.message);
    throw error;
  }
  if (version === null) throw new PermanentJobError("Google's file does not state its version");
  return version;
};

/**
 * Tells those who can import that Google has a later version than a tree of theirs holds. A user is
 * told once of each version in a workspace, so running it again adds nothing.
 */
export const createTaxonomyCheckJob = (
  db: DatabaseAdapter,
  fetchGoogle: (signal: AbortSignal) => Promise<Uint8Array> = fetchGoogleTaxonomy
): AnyJobDefinition => ({
  type: TAXONOMY_CHECK_JOB_TYPE,
  payloadSchema: z.object({}),
  handler: async ({ signal }) => {
    const imported = [];
    for (const workspace of await db.workspaces.listWorkspaces()) {
      const trees = (await db.categories.listTrees(workspace.id)).filter(
        tree => tree.source === 'google'
      );
      if (trees.length > 0) imported.push({ workspaceId: workspace.id, trees });
    }
    if (imported.length === 0) return { version: null, notified: 0 };

    const version = readVersion(await fetchGoogle(signal));
    let notified = 0;
    for (const { workspaceId, trees } of imported) {
      signal.throwIfAborted();
      // Versions are ISO dates. A tree without one came with a model import and was never filled.
      const outdated = trees.find(
        tree => tree.source_version !== null && tree.source_version < version
      );
      if (!outdated) continue;
      const params: NotificationParams = {
        type: 'taxonomy.new_version',
        tree: outdated.code,
        tree_label: outdated.label,
        version,
        current: outdated.source_version!
      };
      for (const userId of await importersOf(db, workspaceId)) {
        const saved = await notify(db, {
          id: randomUUID(),
          workspace_id: workspaceId,
          user_id: userId,
          kind: 'taxonomy.new_version',
          asset_id: null,
          change_request_id: null,
          view_id: null,
          job_run_id: null,
          ...notificationText(params, english),
          params,
          // Keys are unique per user, who can be in several workspaces
          dedupe_key: `taxonomy.new_version:${workspaceId}:${version}`,
          read_at: null,
          created_at: new Date()
        });
        if (saved) notified += 1;
      }
    }
    return { version, notified };
  }
});
