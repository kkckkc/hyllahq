import type { DeliveryMode, HeldBackReason } from '@hyllahq/api-types/assetDeliveryContract';
import { resolveAlt } from '@hyllahq/api-types/altText';
import type { ResolvedLink, ResolvableLink } from './resolveAssets';
import type { AssetRenditionDb, ChannelAssetConfigDb } from './db/assetDeliveryDatabase';
import type { AssetLocaleFileDb } from './db/assetsDatabase';

export type ChannelAsset = {
  id: string;
  kind: 'image' | 'video' | 'document';
  sha256: string;
  /** The last day of use, as YYYY-MM-DD; null when there is no end to the rights. */
  expires_at: string | null;
};

export type ChannelAssetsRequest<A extends ChannelAsset, L extends ResolvableLink> = {
  channel: string;
  locale: string;
  /** The date now, as YYYY-MM-DD, which an asset past its last day of use is held back from. */
  today: string;
  /** The locales after it that are tried in turn, from its fallback chain. */
  fallbacks: readonly string[];
  /** Every link of the record's chain with its state, from `resolveAssets`. */
  resolved: readonly ResolvedLink<L & { asset_id: string }>[];
  assets: ReadonlyMap<string, A>;
  /** The channels links are limited to by link; a link not in it goes to every channel. */
  linkChannels: ReadonlyMap<string, ReadonlySet<string>>;
  config: ChannelAssetConfigDb;
  /** The renditions made for the channel, of any asset. */
  renditions: readonly AssetRenditionDb[];
  /** The alt texts of the links themselves, by link. */
  alt: ReadonlyMap<string, Readonly<Record<string, string>>>;
  /** The default alt texts of the images, by asset. */
  defaultAlt: ReadonlyMap<string, Readonly<Record<string, string>>>;
  localeFiles: readonly AssetLocaleFileDb[];
};

export type ChannelRenditionState = {
  code: string;
  format: 'webp' | 'jpg' | 'png';
  width: number | null;
  height: number | null;
  size: number | null;
  ready: boolean;
};

export type ChannelAssetEntry<A extends ChannelAsset, L extends ResolvableLink> = {
  link: L & { asset_id: string };
  asset: A;
  depth: number;
  delivered: boolean;
  reason: HeldBackReason | null;
  as: 'renditions' | DeliveryMode;
  renditions: ChannelRenditionState[];
  alt: string | null;
  alt_locale: string | null;
  alt_source: 'link' | 'asset' | null;
  version_locale: string | null;
  caption_locale: string | null;
};

/** The rendition settings, as they are kept with a generated file to tell when they changed. */
export const renditionSpec = (rendition: ChannelAssetConfigDb['renditions'][number]) =>
  JSON.stringify([
    rendition.format,
    rendition.max_width,
    rendition.max_height,
    rendition.fit,
    rendition.quality
  ]);

/**
 * What a channel receives of the assets a record has, in a locale. A link is held back when the
 * record hides it, when another link takes its place in a single role, when it is limited to other
 * channels, when the rights to the asset have expired, and, for an image, until every rendition of the channel is generated from its current
 * file. Alt text, captions and language versions follow the locale's fallback chain; `resolveAlt` says
 * when the default alt text of an image is used.
 */
export const resolveChannelAssets = <A extends ChannelAsset, L extends ResolvableLink>(
  request: ChannelAssetsRequest<A, L>
): ChannelAssetEntry<A, L>[] => {
  const { config, channel } = request;
  const chain = [request.locale, ...request.fallbacks];
  const made = new Map(
    request.renditions
      .filter(rendition => rendition.channel_code === channel)
      .map(rendition => [`${rendition.asset_id}\u0000${rendition.rendition_code}`, rendition])
  );
  const fileIn = (assetId: string, purpose: 'caption' | 'version') => {
    const files = request.localeFiles.filter(
      file => file.asset_id === assetId && file.purpose === purpose
    );
    for (const locale of chain) {
      if (files.some(file => file.locale === locale)) return locale;
    }
    return null;
  };

  return request.resolved.flatMap(entry => {
    const asset = request.assets.get(entry.link.asset_id);
    if (asset === undefined) return [];
    const limited = request.linkChannels.get(entry.link.id);
    let reason: HeldBackReason | null = null;
    if (entry.hidden_here || entry.hidden_above) reason = 'hidden';
    else if (!entry.effective) reason = 'outranked';
    else if (limited !== undefined && limited.size > 0 && !limited.has(channel)) {
      reason = 'not_in_channel';
    } else if (asset.expires_at !== null && asset.expires_at < request.today) {
      reason = 'rights_expired';
    }

    const renditions: ChannelRenditionState[] =
      asset.kind === 'image'
        ? config.renditions.map(rendition => {
            const row = made.get(`${asset.id}\u0000${rendition.code}`);
            const ready =
              row !== undefined &&
              row.source_sha256 === asset.sha256 &&
              row.spec === renditionSpec(rendition);
            return {
              code: rendition.code,
              format: rendition.format,
              width: ready ? row.width : null,
              height: ready ? row.height : null,
              size: ready ? row.size : null,
              ready
            };
          })
        : [];
    if (reason === null && renditions.some(rendition => !rendition.ready)) {
      reason = 'rendition_pending';
    }

    const alt =
      asset.kind === 'image'
        ? resolveAlt(
            request.alt.get(entry.link.id) ?? {},
            request.defaultAlt.get(asset.id) ?? {},
            request.locale,
            request.fallbacks
          )
        : null;
    return [
      {
        link: entry.link,
        asset,
        depth: entry.depth,
        delivered: reason === null,
        reason,
        as:
          asset.kind === 'image' && renditions.length > 0
            ? ('renditions' as const)
            : asset.kind === 'image'
              ? ('file' as const)
              : config[asset.kind],
        renditions,
        alt: alt?.text ?? null,
        alt_locale: alt?.locale ?? null,
        alt_source: alt?.source ?? null,
        version_locale: asset.kind === 'document' ? fileIn(asset.id, 'version') : null,
        caption_locale: asset.kind === 'video' ? fileIn(asset.id, 'caption') : null
      }
    ];
  });
};
