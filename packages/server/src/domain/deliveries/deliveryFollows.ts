import { supportsReleases } from '@hyllahq/api-types/deliveriesContract';
import type { DatabaseAdapter } from '../../db/database';
import type { DeliveryTargetDb } from './db/deliveriesDatabase';

/** Whether live data may decide the content of the target: on a schedule or with Deliver now. */
export const takesLiveData = ({ follows }: Pick<DeliveryTargetDb, 'follows'>) =>
  follows !== 'releases';

/** Why the target cannot be sent releases or rollbacks; null when it can. */
export const releaseProblem = ({
  name,
  format,
  follows
}: Pick<DeliveryTargetDb, 'name' | 'format' | 'follows'>) => {
  if (!supportsReleases(format)) return `${name} sends changes of live data, not releases`;
  return follows === 'live' ? `${name} follows live data and cannot be sent releases` : null;
};

/** Why the targets of the channel cannot be used for a release; null when they can. */
export const releaseTargetsProblem = async (
  db: DatabaseAdapter,
  workspace: string,
  channel: string,
  ids: readonly string[]
) => {
  const targets = await db.deliveries.listTargets(workspace, channel);
  for (const target of targets) {
    const problem = ids.includes(target.id) ? releaseProblem(target) : null;
    if (problem !== null) return problem;
  }
  return null;
};

/** What is still going to send releases to the target; null when nothing is. */
export const plannedRelease = async (
  db: DatabaseAdapter,
  { id, workspace_id, channel_code }: DeliveryTargetDb
) => {
  const releases = await db.releases.unsentPublications(workspace_id, channel_code);
  const release = releases.find(({ targets }) => targets.includes(id));
  if (release !== undefined) return `the release ${release.name}`;
  const definitions = await db.recurring.listDefinitions(workspace_id, { channel: channel_code });
  const recurring = definitions.find(({ targets }) => targets?.includes(id));
  return recurring === undefined ? null : `the recurring release ${recurring.name}`;
};
