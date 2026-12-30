import type { Catalog } from '@hyllahq/api-types/catalogsContract';
import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { DeliveryTarget } from '@hyllahq/api-types/deliveriesContract';
import type { HomeChannel } from '@hyllahq/api-types/homeContract';
import { channelTone } from '../home/homeFormat';
import { ago } from '../lib/ago';
import { t } from '../i18n/i18n';
import { recurrenceText } from '../recurring/recurrenceText';

/** The colour of the dot of a channel: whether something about it is to be looked at. */
export const toneOf = (channel: Pick<Channel, 'paused'>, health: HomeChannel | undefined) => {
  if (channel.paused !== null) return 'warn';
  const tone = health === undefined ? 'idle' : channelTone(health);
  return tone === 'review' ? 'info' : tone;
};

export type CatalogSection = {
  /** Null for the channels in no catalog, which publish from the whole workspace. */
  catalog: Catalog | null;
  channels: Channel[];
};

/**
 * The global section and then every catalog, each with its channels. Unlike the groups of a picker,
 * a catalog without channels is listed too, as this is where it gets one.
 */
export const catalogSections = (
  catalogs: readonly Catalog[],
  channels: readonly Channel[]
): CatalogSection[] =>
  [null, ...catalogs].map(catalog => ({
    catalog,
    channels: channels.filter(channel => channel.catalog_code === (catalog?.code ?? null))
  }));

/** Every locale the channels publish in, each once. */
export const localesOf = (channels: readonly Pick<Channel, 'locale_codes'>[]) => [
  ...new Set(channels.flatMap(channel => channel.locale_codes))
];

/** Every currency the channels are limited to; null when one of them takes any. */
export const currenciesOf = (channels: readonly Pick<Channel, 'currency_codes'>[]) =>
  channels.some(channel => channel.currency_codes.length === 0)
    ? null
    : [...new Set(channels.flatMap(channel => channel.currency_codes))];

/** How much of the workspace a catalog holds, as a percentage; nothing of an empty workspace. */
export const shareOf = (records: number, total: number) =>
  total === 0 ? 0 : Math.min(100, (records / total) * 100);

/** When a target is sent something: with releases, on its schedule or by hand. */
export const describeTiming = ({ follows, live }: Pick<DeliveryTarget, 'follows' | 'live'>) => {
  if (follows === 'releases') return t('channels.deliveredByRelease');
  if (live === null) return t('channels.deliveredByHand');
  return live.paused ? t('channels.deliveryPaused') : recurrenceText(live.recurrence);
};

/** How long ago a channel was paused, and by whom. */
export const pausedText = ({ at, by }: NonNullable<Channel['paused']>) =>
  by === null
    ? t('channels.pausedAgo', { when: ago(at) })
    : t('channels.pausedAgoBy', { when: ago(at), name: by.name });

/** The target to name for a channel, how it is sent and how many more there are; null for none. */
export const mainTarget = (
  targets: readonly Pick<DeliveryTarget, 'name' | 'enabled' | 'live' | 'follows'>[]
) => {
  const first = targets.find(target => target.enabled) ?? targets[0];
  if (first === undefined) return null;
  return {
    name: first.name,
    timing: first.enabled ? describeTiming(first) : t('channels.deliveryDisabled'),
    more: targets.length - 1
  };
};

/** Whether some targets get live data while others wait for releases, so what they say can differ. */
export const mixesDeliveries = (targets: readonly Pick<DeliveryTarget, 'follows'>[]) =>
  targets.some(({ follows }) => follows === 'live') &&
  targets.some(({ follows }) => follows === 'releases');

/** What the targets of a channel are sent, such as `4 delivery targets · live + releases`. */
export const describeDeliveries = (targets: readonly Pick<DeliveryTarget, 'follows'>[]) =>
  targets.length === 0
    ? t('channels.notDelivered')
    : [
        t('channels.targetCount', { count: targets.length }),
        ...(mixesDeliveries(targets)
          ? [t('channels.sentBoth')]
          : targets.every(({ follows }) => follows === 'live')
            ? [t('channels.sentLive')]
            : targets.every(({ follows }) => follows === 'releases')
              ? [t('channels.deliveredByRelease')]
              : [])
      ].join(' · ');
