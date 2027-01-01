import { sendsAssets } from '@hyllahq/api-types/deliveriesContract';
import type { Access } from '@hyllahq/api-types/permissions';
import type { DatabaseAdapter } from '../../db/database';
import { exportChannel } from '../channels/channelExport';
import { exportedOf } from '../liveDeliveries/liveCriteria';
import type { LiveDeliveryDb } from '../liveDeliveries/db/liveDeliveriesDatabase';
import type { ChannelDb } from '../locales/db/localesDatabase';
import { fingerprint } from '../releases/fingerprint';
import { reachAtStart } from '../transfers/runAuthority';
import { assetsFolderOf } from './assetPaths';
import { changedRoots, rootsById } from './changedProducts';
import { planChanges, productsToCompare } from './changesPlan';
import type { DeliveryBaselineDb, DeliveryTargetDb } from './db/deliveriesDatabase';
import { checkDelivery } from './deliveryValidation';
import { staleAssetRoots } from './staleAssets';
import { staleLinkRoots } from './staleLinks';
import { layoutOf } from './fastPathPlan';

type Asked = {
  db: DatabaseAdapter;
  target: DeliveryTargetDb;
  channel: ChannelDb;
  access: Access;
  live: LiveDeliveryDb | null;
  /** The products the criteria match; undefined without criteria */
  matched: readonly string[] | undefined;
  /** The change feed as it was before anything else was read */
  position: number;
  signal: AbortSignal;
};

const baselineOf = ({ target, access, matched, position }: Asked): DeliveryBaselineDb => ({
  target_id: target.id,
  layout: layoutOf(target),
  position,
  matched: matched === undefined ? null : [...matched],
  unconfirmed: [],
  access: fingerprint(reachAtStart(access, 'export'))
});

/** Everything the target is to have. */
export const prepareFull = async (asked: Asked) => {
  const { db, target, channel, access, live, matched } = asked;
  // The receiver drops what is not in the file, so what is left there without a match is in it too
  const kept =
    matched !== undefined && live?.when_unmatched === 'keep'
      ? (await db.listings.listed(target.id)).map(listing => listing.root_id)
      : [];
  const products = matched && [...new Set([...matched, ...kept])];
  const entities = await exportChannel(db, channel, target.locale, access, products, {
    links: true,
    assets: sendsAssets(target),
    files: assetsFolderOf(target) !== null
  });
  const { accepted, rejections } = checkDelivery(entities, target);
  return {
    upserts: accepted,
    removals: [],
    rejections,
    rootOf: undefined,
    next: baselineOf(asked)
  };
};

/**
 * What the target holds otherwise than it is to have, looking only at the products that may have
 * changed since the baseline, or that link to something that did, or whose assets did. Expects what no longer matches to be marked.
 */
export const prepareChanges = async (asked: Asked & { baseline: DeliveryBaselineDb }) => {
  const { db, target, channel, access, live, matched, position, signal, baseline } = asked;
  const workspaceId = target.workspace_id;
  const next = baselineOf(asked);
  const uncertain = await rootsById(db, workspaceId, baseline.unconfirmed);
  const edited =
    baseline.position === null || baseline.access !== next.access
      ? undefined
      : await changedRoots(db, workspaceId, baseline.position, position, signal);
  const products = productsToCompare({
    changed: edited && [
      ...new Set([
        ...edited,
        ...(await staleLinkRoots(db, target, channel, access)),
        ...(await staleAssetRoots(db, target, channel, access))
      ])
    ],
    matched,
    matchedBefore: baseline.matched,
    uncertain: [...new Set(uncertain.values())]
  });
  const exported =
    products?.length === 0
      ? []
      : await exportChannel(db, channel, target.locale, access, products, {
          links: true,
          assets: sendsAssets(target),
          files: assetsFolderOf(target) !== null
        });
  const { accepted, rejections } = checkDelivery(exported, target);
  const held = products?.length === 0 ? [] : await db.listings.listed(target.id, products);

  // What may have arrived is not listed when it was new, so it is told apart here whether it left
  const offered = new Set(
    [...(await exportedOf(db, channel, [...new Set(uncertain.values())])).values()].flat()
  );
  const matching = matched && new Set(matched);
  const lost = baseline.unconfirmed.filter(
    id =>
      !offered.has(id) ||
      (live?.when_unmatched === 'remove' &&
        matching !== undefined &&
        !matching.has(uncertain.get(id)!))
  );
  const pending = await db.listings.pending(workspaceId, target.id);
  const roots = await rootsById(
    db,
    workspaceId,
    exported.map(row => row.entity_id)
  );
  const rootOf = (id: string) => roots.get(id) ?? id;
  const { upserts, removals } = planChanges(target, {
    held,
    exported,
    accepted,
    leaving: [...pending.map(listing => listing.entity_id), ...lost],
    unconfirmed: new Set(baseline.unconfirmed),
    rootOf
  });
  const settled = new Set([...upserts.map(row => row.entity_id), ...removals]);
  return {
    upserts,
    removals,
    rejections,
    rootOf,
    next: { ...next, unconfirmed: baseline.unconfirmed.filter(id => !settled.has(id)) }
  };
};
