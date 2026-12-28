import type { PublicationOptions, ReleaseSelection } from '@hyllahq/api-types/releasesContract';
import { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import { enqueueJob } from '../jobs/enqueueJob';
import type {
  NewChannelRelease,
  PublicationData,
  PublicationUpdate,
  ReleaseDb,
  ReleaseRequest,
  ReleaseSummary
} from './db/releasesDatabase';
import { publicationOf } from './publicationPlan';

export const publicationJob = {
  type: 'release.publication',
  payloadSchema: z.object({ id: z.string(), revision: z.number().int() })
};

/** Has the job go on with a release at the time. */
export const queuePublication = (
  db: DatabaseAdapter,
  workspace: string,
  payload: z.infer<typeof publicationJob.payloadSchema>,
  at: Date
) =>
  enqueueJob(db, publicationJob, payload, {
    workspaceId: workspace,
    plannedAt: at,
    dedupeKey: `${payload.id}:${payload.revision}`
  });

export const publicationTime = ({ options: { timing } }: Pick<PublicationData, 'options'>) =>
  timing.mode === 'scheduled' ? new Date(Math.max(Date.now(), Date.parse(timing.at))) : new Date();

/** A channel release with its delivery plan. */
export type ReleasePart = { row: ReleaseSummary; plan: PublicationData };
/** A release that is delivered. One made to only keep a snapshot has no plan, and is not one. */
export type PlannedRelease = { release: ReleaseDb; parts: ReleasePart[] };

/** The release with its parts; null when it is gone or is only a snapshot. */
export const loadRelease = async (
  db: DatabaseAdapter,
  workspace: string,
  id: string
): Promise<PlannedRelease | null> => {
  const release = await db.releases.getRelease(workspace, id);
  if (release === null) return null;
  const parts = (await db.releases.listParts(workspace, [id])).flatMap(row => {
    const plan = publicationOf(row);
    return plan === null ? [] : [{ row, plan }];
  });
  return parts.length === 0 ? null : { release, parts };
};

export const requestOf = (release: ReleaseDb, row: ReleaseSummary): ReleaseRequest => ({
  id: row.id,
  release_id: release.id,
  workspace_id: release.workspace_id,
  channel_code: row.channel_code,
  locale: row.locale,
  name: release.name,
  created_by: release.created_by,
  token_id: release.token_id,
  created_at: release.created_at,
  job_run_id: null,
  selection: release.selection
});

/** Whether anything of the release was given to a target. */
export const isSending = (parts: readonly Pick<ReleasePart, 'plan'>[]) =>
  parts.some(({ plan }) => plan.targets.some(target => target.run_id !== null));

export type PartUpdate = { id: string; update: PublicationUpdate };
export type ReleaseUpdate = {
  due: Date | null;
  selection?: ReleaseSelection;
  parts: PartUpdate[];
  added?: NewChannelRelease[];
  removed?: string[];
};

/**
 * Changes the release and its parts together, and queues its job when it is due. Returns false when
 * the release changed since it was read. To be used in a transaction.
 */
export const saveRelease = async (
  tx: DatabaseAdapter,
  { id, workspace_id: workspace, revision }: Pick<ReleaseDb, 'id' | 'workspace_id' | 'revision'>,
  { due, selection, parts, added = [], removed = [] }: ReleaseUpdate
) => {
  if (!(await tx.releases.updateRelease(workspace, id, revision, { due, selection }))) return false;
  for (const part of removed) await tx.releases.removePart(workspace, part);
  for (const part of added) await tx.releases.addPart(workspace, id, part);
  for (const part of parts) await tx.releases.updatePart(workspace, part.id, part.update);
  if (due !== null) await queuePublication(tx, workspace, { id, revision: revision + 1 }, due);
  return true;
};

/** The plan of a channel release that is to be checked for the first time. */
export const newPlan = (options: PublicationOptions, entity_type_id: string): PublicationData => ({
  options,
  entity_type_id,
  state: 'checking',
  targets: [],
  issues: [],
  fingerprint: null,
  product_ids: [],
  approval_role: null,
  approval_label: null,
  approved_by: null,
  approved_name: null,
  approved_at: null,
  previous_release_id: null,
  pending_reviews: 0,
  error: null
});
