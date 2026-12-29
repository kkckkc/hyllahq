import type { Access } from '@hyllahq/api-types/permissions';
import { MODEL_READS, withCachedReads } from '../../db/cachedReads';
import type { DatabaseAdapter } from '../../db/database';
import { createLogger } from '../../utils/logger';
import { createStaleEvaluator } from '../../utils/staleEvaluator';
import { exportTaxonomy } from '../categories/taxonomy/exportTaxonomy';
import {
  type CompletenessContext,
  loadCompletenessContext
} from '../completeness/completenessService';
import type { ReadinessStatusRow, StoredIssue } from './db/readinessDatabase';
import { toStoredIssue } from './readinessIssues';
import { exportedOf, findIssues, loadRecordTree, readinessOf } from './readinessService';

const logger = createLogger('readiness');

/** What is stored holds for everyone, so it counts every issue. */
const EVERYTHING: Access = { isAdmin: true, grants: [] };

/** What every channel and locale of one product asks for again. */
const PRODUCT_READS = {
  assetLinks: ['listLinks', 'listHidden', 'listAlt'],
  assets: ['getAsset', 'listDefaultAlt'],
  catalogs: ['listEffectiveForEntities'],
  channels: ['leftOut'],
  relations: ['listTypes', 'listForEntity'],
  values: ['listCandidates', 'listEntityIdsWithValue']
} as const;

/**
 * Whether a product is ready for each channel it is in and each locale of the channel, as a release
 * for that channel and locale finds it, except that the status of the records does not count, and
 * the issues it has in them.
 */
export const evaluateReadiness = async (
  adapter: DatabaseAdapter,
  workspaceId: string,
  rootId: string,
  context: CompletenessContext
): Promise<{ rows: ReadinessStatusRow[]; issues: StoredIssue[] }> => {
  const db = withCachedReads(withCachedReads(adapter, MODEL_READS), PRODUCT_READS);
  const tree = await loadRecordTree(db, workspaceId, rootId);
  const rows: ReadinessStatusRow[] = [];
  for (const channel of context.channels) {
    const exported = exportedOf(tree, channel.syndication_level ?? 0);
    const taxonomy = exportTaxonomy(db, channel, { entityIds: [...tree.below.keys()] });
    const enabled = channel.locale_codes.filter(code => context.enabled.has(code));
    // Asked for one locale at a time, as a value that falls back is then an issue of that locale
    for (const locale of enabled.length > 0 ? enabled : ['']) {
      const [readiness] = await readinessOf(db, workspaceId, rootId, EVERYTHING, {
        channel: channel.code,
        locale,
        exported,
        context,
        taxonomy
      });
      // The channel is sent nothing of it, so it is neither
      if (!readiness?.included || readiness.variants.length === 0) break;
      rows.push({
        channel: channel.code,
        locale,
        status: readiness.status === 'blocked' ? 'not_ready' : 'ready'
      });
    }
  }
  // For all locales at once, as the readiness of the record itself shows its issues
  const found = await findIssues(db, workspaceId, rootId, EVERYTHING, { context });
  const issues = new Map<string, StoredIssue>();
  for (const { channel, issues: own } of found) {
    for (const issue of own) {
      const stored = toStoredIssue(channel, issue);
      // Found once for each locale that falls back to the same value
      issues.set(JSON.stringify([channel, stored.issue_key, stored.entity_id]), stored);
    }
  }
  return { rows, issues: [...issues.values()] };
};

/** Keeps the readiness that the record list filters on: evaluates the products marked as stale. */
export const createReadinessEvaluator = ({
  db,
  ...options
}: {
  db: DatabaseAdapter;
  pollIntervalMs: number;
  now?: () => Date;
}) =>
  createStaleEvaluator({
    ...options,
    db,
    logger,
    queueOf: adapter => adapter.readiness,
    loadContext: workspaceId => loadCompletenessContext(db, workspaceId),
    evaluate: async (stale, context) => {
      const { workspace_id: workspaceId, entity_id: rootId } = stale;
      const root = await db.entities.getEntity(workspaceId, rootId);
      // Deleted since it was marked, which removed the mark too
      if (!root) return;
      // Moved below another record, which was marked when it was
      const { rows, issues } =
        root.parent_id === null
          ? await evaluateReadiness(db, workspaceId, rootId, context)
          : { rows: [], issues: [] };
      await db.core.transaction(async tx => {
        // Marked again or claimed by another while this ran, who evaluates it after what changed
        if (!(await tx.readiness.holdsStale(stale))) return;
        await tx.readiness.replaceForRoot(workspaceId, rootId, rows, issues);
        await tx.readiness.clearStale(stale);
      });
    }
  });
