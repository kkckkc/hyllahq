import type { Catalog } from '@hyllahq/api-types/catalogsContract';
import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { DeliveryTarget } from '@hyllahq/api-types/deliveriesContract';
import { ago } from '../lib/ago';
import { t } from '../i18n/i18n';
import { recurrenceText } from '../recurring/recurrenceText';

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

/** When a target is sent something: with releases, by its live delivery or by hand. */
export const describeTiming = ({
  follows,
  live_delivery
}: Pick<DeliveryTarget, 'follows' | 'live_delivery'>) => {
  if (follows === 'releases') return t('channels.deliveredByRelease');
  if (live_delivery === null) return t('channels.deliveredByHand');
  return live_delivery.paused
    ? t('channels.deliveryPaused')
    : recurrenceText(live_delivery.recurrence);
};

/** How long ago a channel was paused, and by whom. */
export const pausedText = ({ at, by }: NonNullable<Channel['paused']>) =>
  by === null
    ? t('channels.pausedAgo', { when: ago(at) })
    : t('channels.pausedAgoBy', { when: ago(at), name: by.name });

/** Where a channel is delivered, such as `Shop feed · Every 4 hours`, and how many more places. */
export const describeTargets = (
  targets: readonly Pick<DeliveryTarget, 'name' | 'enabled' | 'live_delivery' | 'follows'>[]
) => {
  const first = targets.find(target => target.enabled) ?? targets[0];
  if (first === undefined) return t('channels.notDelivered');
  return [
    first.name,
    !first.enabled ? t('channels.deliveryDisabled') : describeTiming(first),
    ...(targets.length > 1 ? [t('channels.moreTargets', { count: targets.length - 1 })] : [])
  ].join(' · ');
};
