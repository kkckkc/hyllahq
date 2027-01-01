import type { WorkspaceReleaseIssue } from '@hyllahq/api-types/workspaceReleasesContract';
import type { DatabaseAdapter } from '../../db/database';
import type { ReleaseSummary } from './db/releasesDatabase';
import { publicationOf } from './publicationPlan';

/**
 * What the receivers refused of a release when it was sent or found wrong with it later, and what was
 * held back as the file of an asset could not be uploaded. A record that something else has been sent for since is reported there, and keeps what was last found here.
 */
export const receiverRefusals = async (
  db: DatabaseAdapter,
  rows: readonly ReleaseSummary[]
): Promise<WorkspaceReleaseIssue[]> => {
  const issues: WorkspaceReleaseIssue[] = [];
  for (const row of rows) {
    const runs = (publicationOf(row)?.targets ?? []).flatMap(({ id, run_id }) =>
      run_id === null ? [] : [{ target: id, run: run_id }]
    );
    if (runs.length === 0) continue;
    const roots = await db.releases.getRoots(row.id);
    for (const { target, run } of runs) {
      const rejections = await db.deliveries.listRejections(run, Number.MAX_SAFE_INTEGER, 0);
      for (const rejection of rejections) {
        const { code } = rejection.reason;
        if (code !== 'refused' && code !== 'processing' && code !== 'asset') continue;
        issues.push({
          product_id: roots[rejection.entity_id] ?? rejection.entity_id,
          entity_id: rejection.entity_id,
          target_id: target,
          reason: { kind: 'validation', rejection },
          channel: row.channel_code,
          locale: row.locale
        });
      }
    }
  }
  return issues;
};
