import type { Access } from '@hyllahq/api-types/permissions';
import { BULK_ACTION_MAX_RECORDS } from '@hyllahq/api-types/bulkActionsContract';
import type { PublicationOptions, ReleaseSelection } from '@hyllahq/api-types/releasesContract';
import type {
  ReleaseForecast,
  WorkspaceReleaseIssue
} from '@hyllahq/api-types/workspaceReleasesContract';
import { MODEL_READS, withCachedReads } from '../../db/cachedReads';
import type { DatabaseAdapter } from '../../db/database';
import { found } from '../../utils/orpcHelpers';
import { exportTaxonomy } from '../categories/taxonomy/exportTaxonomy';
import { loadCompletenessContext } from '../completeness/completenessService';
import { exportedOf } from '../liveDeliveries/liveCriteria';
import { channelScope } from '../channels/channelScope';
import type { ChannelDb } from '../locales/db/localesDatabase';
import { readinessOf } from '../readiness/readinessService';
import { readTitles } from '../variants/variantTree';
import { policyApplies } from './publicationPlan';
import { isBlocking } from './releaseApi';
import { criteriaSearch, ReleaseCriteriaError, searchCriteria } from './releaseCriteria';
import { type PartPlace, placeKey } from './releaseParts';

type Asked = {
  workspace: string;
  user: string;
  selection: ReleaseSelection;
  targets: readonly PartPlace[];
  exclusions: readonly string[];
  action: PublicationOptions['action'];
  offset: number;
  limit: number;
};

type HeldBack = {
  channel: ChannelDb;
  locale: string;
  product: string;
  /** The records the channel is sent of it; null when it publishes none */
  exported: string[] | null;
};

/** The products that the catalog or the conditions of the channel leave out. */
const outsideOf = async (db: DatabaseAdapter, channel: ChannelDb, products: readonly string[]) => {
  if (products.length === 0) return new Set<string>();
  const catalogs = Map.groupBy(
    await db.catalogs.listEffectiveForEntities(channel.workspace_id, [...products]),
    row => row.entity_id
  );
  const leftOutBy = await channelScope(db, channel, products);
  return new Set(
    products.filter(
      id =>
        leftOutBy(
          id,
          (catalogs.get(id) ?? []).map(row => row.catalog_code)
        ) !== null
    )
  );
};

/**
 * What a release would hold and hold back. Which products are held back goes by what is stored of
 * readiness; why is worked out for the page that is asked for only.
 */
export const forecastRelease = async (
  database: DatabaseAdapter,
  access: Access,
  { workspace, user, selection, targets, exclusions, action, offset, limit }: Asked
): Promise<ReleaseForecast> => {
  const db = withCachedReads(database, MODEL_READS);
  const excluded = new Set(exclusions);
  const places: ReleaseForecast['places'] = [];
  const heldBack: HeldBack[] = [];
  const sent = new Set<string>();

  const distinct = new Map(targets.map(target => [placeKey(target), target]));
  for (const { channel_code, locale } of distinct.values()) {
    const channel = found(
      await db.locales.getChannel(workspace, channel_code),
      'Channel not found'
    );
    const place = { channel: channel_code, locale };
    const asked = { workspace_id: workspace, created_by: user, locale, selection };
    let matched: string[];
    try {
      matched = selection.ids ?? (await searchCriteria(db, access, asked, channel)).products;
      if (matched.length > BULK_ACTION_MAX_RECORDS) {
        throw new ReleaseCriteriaError('too_many_matches');
      }
      if (matched.length === 0) throw new ReleaseCriteriaError('no_matches');
    } catch (error) {
      if (!(error instanceof ReleaseCriteriaError)) throw error;
      const none = error.code === 'no_matches';
      places.push({
        ...place,
        matched: none ? 0 : null,
        blocked: 0,
        outside: 0,
        problem: error.code
      });
      continue;
    }
    const products = matched.filter(id => !excluded.has(id));
    if (action === 'remove') {
      for (const product of products) sent.add(product);
      places.push({ ...place, matched: matched.length, blocked: 0, outside: 0, problem: null });
      continue;
    }
    const exported = await exportedOf(db, channel, products);
    const blocked = new Set(
      exported.size === 0
        ? []
        : await db.entities.searchEntityIds(workspace, {
            ...(await criteriaSearch(db, access, asked, {
              match: 'all',
              conditions: [
                { field: 'readiness', channel: channel_code, locale, value: 'not_ready' }
              ]
            })),
            ids: [...exported.keys()]
          })
    );
    const unsent = products.filter(id => !exported.has(id));
    const outside = await outsideOf(db, channel, unsent);
    for (const product of products) {
      if (outside.has(product)) continue;
      const records = exported.get(product) ?? null;
      if (records !== null && !blocked.has(product)) sent.add(product);
      else heldBack.push({ channel, locale, product, exported: records });
    }
    places.push({
      ...place,
      matched: matched.length,
      blocked: blocked.size + unsent.length - outside.size,
      outside: outside.size,
      problem: null
    });
  }

  const page = heldBack.slice(offset, offset + limit);
  const context = page.length === 0 ? null : await loadCompletenessContext(db, workspace);
  const issues: WorkspaceReleaseIssue[] = [];
  for (const { channel, locale, product, exported } of page) {
    const about = { product_id: product, target_id: null, channel: channel.code, locale };
    if (exported === null) {
      issues.push({
        ...about,
        entity_id: product,
        reason: { kind: 'ineligible' }
      });
      continue;
    }
    const [readiness] = await readinessOf(db, workspace, product, access, {
      channel: channel.code,
      locale,
      exported,
      context: context!,
      taxonomy: exportTaxonomy(db, channel)
    });
    for (const issue of readiness?.issues ?? []) {
      for (const entity_id of issue.entity_ids) {
        const found: WorkspaceReleaseIssue = {
          ...about,
          entity_id,
          reason: { kind: 'readiness', issue: { ...issue, entity_ids: [entity_id] } }
        };
        if (isBlocking(found)) issues.push(found);
      }
    }
  }

  const policy = await db.releases.getPolicy(workspace);
  const role =
    policy !== null && policyApplies(policy, sent.size)
      ? await db.workspaces.getRole(workspace, policy.role_id)
      : null;
  const ids = [...new Set(issues.flatMap(issue => [issue.product_id, issue.entity_id]))];
  return {
    products: sent.size,
    blocked: new Set(heldBack.map(({ product }) => product)).size,
    approval: role ? { label: role.label } : null,
    places,
    total: heldBack.length,
    issues,
    titles: Object.fromEntries(ids.length === 0 ? [] : await readTitles(db, workspace, ids))
  };
};
