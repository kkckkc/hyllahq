import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { DeliveryTarget } from '@hyllahq/api-types/deliveriesContract';
import { isPaused, type Updates, updatesOf } from './targetText';

export type ListedTarget = { channel: Channel; target: DeliveryTarget };

/** The groups that are counted above the list, and can be shown on their own. */
export const TARGET_GROUPS = ['all', 'attention', 'releases', 'paused'] as const;
export type TargetGroup = (typeof TARGET_GROUPS)[number];

/** The channels in no catalog, as a choice beside the codes of the catalogs. */
export const GLOBAL = ':global';

export type DeliveriesFilter = {
  group: TargetGroup;
  text: string;
  /** The code of a catalog, or GLOBAL; empty for all */
  catalog: string;
  updates: Updates | '';
};

export const NO_FILTER: DeliveriesFilter = { group: 'all', text: '', catalog: '', updates: '' };

const isIn: Record<TargetGroup, (listed: ListedTarget) => boolean> = {
  all: () => true,
  // Something went wrong or is missing, or someone has to choose
  attention: ({ target: { follows, last_run, missing_sources } }) =>
    follows === null ||
    missing_sources.length > 0 ||
    last_run?.status === 'failed' ||
    (last_run?.rejected_records ?? 0) > 0,
  releases: ({ target }) => target.follows === 'releases',
  paused: ({ channel, target }) => channel.paused !== null || isPaused(target)
};

/** How many targets are in each of the groups. */
export const countGroups = (targets: readonly ListedTarget[]) =>
  TARGET_GROUPS.map(group => ({ group, count: targets.filter(isIn[group]).length }));

export const filterTargets = <T extends ListedTarget>(
  targets: readonly T[],
  { group, text, catalog, updates }: DeliveriesFilter
) => {
  const sought = text.trim().toLocaleLowerCase();
  return targets.filter(
    listed =>
      isIn[group](listed) &&
      (sought === '' ||
        [listed.target.name, listed.channel.label].some(name =>
          name.toLocaleLowerCase().includes(sought)
        )) &&
      (catalog === '' || (listed.channel.catalog_code ?? GLOBAL) === catalog) &&
      (updates === '' || updatesOf(listed.target) === updates)
  );
};
