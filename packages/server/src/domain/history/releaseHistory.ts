import type { HistoryLiveChannel, HistoryRelease } from '@hyllahq/api-types/historyContract';
import type { DatabaseAdapter } from '../../db/database';
import {
  exportedOf,
  inChannelCatalog,
  loadRecordTree,
  type RecordTree
} from '../readiness/readinessService';
import type { ListingDb } from '../listings/db/listingsDatabase';
import type { ReleasedRecord } from '../releases/db/releasesDatabase';

type AltLocales = 'all' | readonly string[];

/** The releases that hold the record or its variants, and the version of the record in each. */
const loadReleases = async (
  db: DatabaseAdapter,
  workspace: string,
  tree: RecordTree,
  locales: AltLocales
) => {
  const records = await db.releases.releasesOf(workspace, [...tree.below.keys()]);
  const byRelease = Map.groupBy(records, record => record.release_id);
  const versions = new Map<number, Promise<number | null>>();
  const versionAt = (sequence: number) => {
    const version =
      versions.get(sequence) ?? db.history.latestVersionAt(workspace, tree.id, sequence, locales);
    versions.set(sequence, version);
    return version;
  };
  const versionOf = (held: readonly ReleasedRecord[]) => {
    const own = held.find(record => record.entity_id === tree.id);
    const sequences = new Set((own ? [own] : held).map(record => record.sequence));
    const [sequence] = sequences;
    // The variants a rollback restored can be from different times
    if (sequences.size !== 1 || sequence == null) return Promise.resolve(null);
    return versionAt(sequence);
  };
  /** The version a target got by delivery of live data; null when it is not one known version. */
  const deliveredVersion = async (listings: readonly ListingDb[]) => {
    const own = listings.find(listing => listing.entity_id === tree.id);
    const sent = own ? [own] : listings;
    // Some may be held by a release, or be from before deliveries stored their position
    if (sent.some(listing => listing.history_sequence === null)) return null;
    const delivered = new Set(
      await Promise.all(sent.map(listing => versionAt(listing.history_sequence!)))
    );
    return delivered.size === 1 ? [...delivered][0]! : null;
  };
  return { byRelease, versionOf, deliveredVersion };
};

/** The releases published at or after `from` and before `before`, newest first. */
export const releasesBetween = async (
  db: DatabaseAdapter,
  workspace: string,
  id: string,
  locales: AltLocales,
  { from, before }: { from: Date | null; before: Date | null }
): Promise<HistoryRelease[]> => {
  const tree = await loadRecordTree(db, workspace, id);
  const { byRelease, versionOf } = await loadReleases(db, workspace, tree, locales);
  const releases: HistoryRelease[] = [];
  for (const held of byRelease.values()) {
    const release = held[0]!;
    if (from !== null && release.published_at < from) continue;
    if (before !== null && release.published_at >= before) continue;
    releases.push({
      id: release.release_id,
      name: release.name,
      channel: release.channel_code,
      locale: release.locale,
      published_at: release.published_at.toISOString(),
      version: await versionOf(held),
      rollback: release.rollback_source_id !== null
    });
  }
  return releases;
};

const isArchived = async (db: DatabaseAdapter, workspace: string, tree: RecordTree) => {
  for (const id of tree.chain) {
    const entity = tree.below.get(id) ?? (await db.entities.getEntity(workspace, id));
    if (entity?.status === 'archived') return true;
  }
  return false;
};

/** What each channel that exports the record or its variants holds of it, by channel label. */
export const liveChannels = async (
  db: DatabaseAdapter,
  workspace: string,
  id: string,
  locales: AltLocales
): Promise<HistoryLiveChannel[]> => {
  const tree = await loadRecordTree(db, workspace, id);
  const { byRelease, versionOf, deliveredVersion } = await loadReleases(
    db,
    workspace,
    tree,
    locales
  );
  const released = new Set([...byRelease.values()].map(held => held[0]!.channel_code));
  const listings = Map.groupBy(
    await db.listings.listingsOf(workspace, [...tree.below.keys()]),
    listing => listing.target_id
  );
  const archived = await isArchived(db, workspace, tree);
  const channels = await db.locales.listChannels(workspace);

  const result: HistoryLiveChannel[] = [];
  for (const channel of channels.toSorted((a, b) => a.label.localeCompare(b.label))) {
    const add = (
      state: HistoryLiveChannel['state'],
      release: HistoryLiveChannel['release'] = null,
      version: number | null = null
    ) => result.push({ channel: channel.code, label: channel.label, state, release, version });

    const live = new Set<string>();
    // The versions sent by deliveries of live data
    const delivered = new Set<number | null>();
    let removed = false;
    for (const target of await db.deliveries.listTargets(workspace, channel.code)) {
      const sent = listings.get(target.id) ?? [];
      const held = sent.filter(listing => listing.delisted_at === null);
      const [newest] = held.toSorted((a, b) => b.listed_at.getTime() - a.listed_at.getTime());
      if (newest?.release_id != null) live.add(newest.release_id);
      else if (newest) delivered.add(await deliveredVersion(held));
      else if (sent.length > 0) removed = true;
    }
    if (live.size > 0 || delivered.size > 0) {
      for (const version of delivered) add('delivery', null, version);
      for (const releaseId of live) {
        const held = byRelease.get(releaseId);
        // Rollbacks from before releases knew their records are known by name only
        const release =
          held?.[0] ?? (await db.releases.getSummary(workspace, channel.code, releaseId));
        if (release === null) add('delivery');
        else {
          add(
            'release',
            { id: releaseId, name: release.name },
            held ? await versionOf(held) : null
          );
        }
      }
      continue;
    }
    if (removed) {
      add('removed');
      continue;
    }
    // Released to a target that is gone since, so what the channel holds is not known
    if (released.has(channel.code) || archived) continue;
    const level = channel.syndication_level ?? 0;
    if (tree.depth > level) continue;
    const exported = exportedOf(tree, level).filter(
      entityId => tree.below.get(entityId)?.status !== 'archived'
    );
    if ((await inChannelCatalog(db, workspace, channel, exported)).length > 0) add('none');
  }
  return result;
};
