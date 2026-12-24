import type { HistoryLiveChannel, HistoryRelease } from '@hyllahq/api-types/historyContract';

export type TimelineEntry<T> =
  | { kind: 'version'; created_at: string; version: T }
  | { kind: 'release'; created_at: string; release: HistoryRelease };

/** Versions and the releases published between them, newest first; both come newest first. */
export const timelineOf = <T extends { created_at: string }>(
  versions: readonly T[],
  releases: readonly HistoryRelease[]
): TimelineEntry<T>[] => {
  const entries: TimelineEntry<T>[] = [];
  let next = 0;
  const addReleases = (until: number) => {
    for (; next < releases.length; next++) {
      const release = releases[next]!;
      if (Date.parse(release.published_at) < until) return;
      entries.push({ kind: 'release', created_at: release.published_at, release });
    }
  };
  for (const version of versions) {
    addReleases(Date.parse(version.created_at));
    entries.push({ kind: 'version', created_at: version.created_at, version });
  }
  addReleases(Number.NEGATIVE_INFINITY);
  return entries;
};

export type LiveRelease = { id: string; name: string; version: number | null; channels: string[] };

/** The channels by what they hold; those with the same version of a release go together. */
export const groupLive = (channels: readonly HistoryLiveChannel[]) => {
  const releases = new Map<string, LiveRelease>();
  for (const { release, version, label } of channels) {
    if (release === null) continue;
    // A release is for one channel, so the same one for two channels is two of the same name
    const key = JSON.stringify([release.name, version]);
    const group = releases.get(key);
    if (group) group.channels.push(label);
    else releases.set(key, { ...release, version, channels: [label] });
  }
  const deliveries = new Map<number | null, Set<string>>();
  for (const { state, version, label } of channels) {
    if (state !== 'delivery') continue;
    deliveries.set(version, (deliveries.get(version) ?? new Set()).add(label));
  }
  const labelsOf = (state: HistoryLiveChannel['state']) =>
    channels.filter(channel => channel.state === state).map(channel => channel.label);
  return {
    releases: [...releases.values()].map(group => ({
      ...group,
      channels: [...new Set(group.channels)]
    })),
    deliveries: [...deliveries].map(([version, labels]) => ({ version, channels: [...labels] })),
    removed: labelsOf('removed'),
    none: labelsOf('none')
  };
};

/** The labels of the channels in which each version is live. */
export const liveVersions = (channels: readonly HistoryLiveChannel[]) => {
  const versions = new Map<number, string[]>();
  for (const { version, label } of channels) {
    if (version === null) continue;
    const labels = versions.get(version) ?? [];
    if (!labels.includes(label)) labels.push(label);
    versions.set(version, labels);
  }
  return versions;
};
