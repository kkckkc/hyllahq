import { format, t } from '../i18n/i18n';
import type { Asset, AssetRightsStatus } from '@hyllahq/api-types/assetsContract';

const UNITS = ['KB', 'MB', 'GB', 'TB'];

/** A size in bytes for people: `512 B`, `5.9 MB`, `11 MB`. */
export const formatSize = (bytes: number) => {
  if (bytes < 1024) return `${format().number(bytes)} B`;
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = value < 10 ? 1 : 0;
  const shown = format().number(value, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits
  });
  return `${shown} ${UNITS[unit]}`;
};

/** A duration as `0:42` or `1:02:05`. */
export const formatDuration = (ms: number) => {
  const total = Math.round(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, '0');
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}`
    : `${minutes}:${seconds}`;
};

const TYPE_LABELS: Record<string, string> = {
  'image/jpeg': 'JPG',
  'image/png': 'PNG',
  'image/webp': 'WebP',
  'image/tiff': 'TIFF',
  'video/mp4': 'MP4',
  'application/pdf': 'PDF'
};

export const typeLabel = (contentType: string) => TYPE_LABELS[contentType] ?? contentType;

/** What a card says about an asset under its name, such as `4000 × 4000 · 6.1 MB`. */
export const assetFacts = (asset: Asset) => {
  const shape =
    asset.width !== null && asset.height !== null
      ? `${asset.width} × ${asset.height}`
      : asset.duration_ms !== null
        ? formatDuration(asset.duration_ms)
        : typeLabel(asset.content_type);
  return `${shape} · ${formatSize(asset.size)}`;
};

/** A tag as the server keeps it, or null for one that cannot be a tag. */
export const normalizeTag = (text: string) => {
  const tag = text.trim().toLowerCase();
  return tag === '' || tag.length > 50 || tag.includes(',') ? null : tag;
};

/** How much an asset is used, as `Not used`, `On 1 record` or `On 3 records`. */
export const usageText = (count: number) =>
  count === 0 ? t('assets.notUsed') : t('assets.onRecords', { count });

/** What the uploader is told about an asset that looks like one already in the library. */
export const duplicateWarning = (
  asset: Pick<Asset, 'name' | 'duplicate_of'>
): { title: string; description: string } | null =>
  asset.duplicate_of === null
    ? null
    : {
        title: t('assets.mayBeADuplicate', { name: asset.name }),
        description:
          asset.duplicate_of.kind === 'exact'
            ? t('assets.itIsTheSameFile', { name: asset.duplicate_of.name })
            : t('assets.itLooksLike', { name: asset.duplicate_of.name })
      };

/** The badge of an asset whose rights need attention; null when they are in order. */
export const rightsBadge = (
  asset: Pick<Asset, 'rights_status' | 'expires_at' | 'kind'>
): { text: string; status: AssetRightsStatus } | null => {
  switch (asset.rights_status) {
    case 'expired':
      return {
        text: asset.kind === 'document' ? t('common.expired') : t('assets.rightsExpired'),
        status: 'expired'
      };
    case 'expiring': {
      const date = asset.expires_at === null ? '' : format().date(asset.expires_at);
      const key = asset.kind === 'document' ? 'assets.validUntilDate' : 'assets.expiresDate';
      return { text: t(key, { date }), status: 'expiring' };
    }
    case 'unknown':
      return { text: t('assets.rightsUnknown'), status: 'unknown' };
    default:
      return null;
  }
};

export const SOURCE_LABELS = {
  get uploaded() {
    return t('assets.sourceUploaded');
  },
  get external_dam() {
    return t('assets.sourceExternalDam');
  },
  get migrated() {
    return t('assets.sourceMigrated');
  }
};

export const LICENCE_LABELS = {
  get owned() {
    return t('assets.licenceOwned');
  },
  get licensed() {
    return t('assets.licenceLicensed');
  },
  get unknown() {
    return t('common.unknown');
  }
};
