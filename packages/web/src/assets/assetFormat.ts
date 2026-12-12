import type { Asset, AssetRightsStatus } from '@hyllahq/api-types/assetsContract';

const UNITS = ['KB', 'MB', 'GB', 'TB'];

/** A size in bytes for people: `512 B`, `5.9 MB`, `11 MB`. */
export const formatSize = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${UNITS[unit]}`;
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
  count === 0 ? 'Not used' : `On ${count} ${count === 1 ? 'record' : 'records'}`;

/** What the uploader is told about an asset that looks like one already in the library. */
export const duplicateWarning = (
  asset: Pick<Asset, 'name' | 'duplicate_of'>
): { title: string; description: string } | null =>
  asset.duplicate_of === null
    ? null
    : {
        title: `${asset.name} may be a duplicate`,
        description:
          asset.duplicate_of.kind === 'exact'
            ? `It is the same file as ${asset.duplicate_of.name}.`
            : `It looks like ${asset.duplicate_of.name}.`
      };

/** The badge of an asset whose rights need attention; null when they are in order. */
export const rightsBadge = (
  asset: Pick<Asset, 'rights_status' | 'expires_at' | 'kind'>
): { text: string; status: AssetRightsStatus } | null => {
  const until = asset.kind === 'document' ? 'Valid until' : 'Expires';
  switch (asset.rights_status) {
    case 'expired':
      return { text: asset.kind === 'document' ? 'Expired' : 'Rights expired', status: 'expired' };
    case 'expiring':
      return { text: `${until} ${asset.expires_at}`, status: 'expiring' };
    case 'unknown':
      return { text: 'Rights unknown', status: 'unknown' };
    default:
      return null;
  }
};

export const SOURCE_LABELS = {
  uploaded: 'Uploaded',
  external_dam: 'External DAM',
  migrated: 'Migrated'
} as const;

export const LICENCE_LABELS = {
  owned: 'Owned',
  licensed: 'Licensed',
  unknown: 'Unknown'
} as const;
