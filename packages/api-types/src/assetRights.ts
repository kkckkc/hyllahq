import {
  ASSET_EXPIRY_WARNING_DAYS,
  type AssetLicence,
  type AssetRightsStatus
} from './assetsContract';

const DAY_MS = 86_400_000;

/** A date as `YYYY-MM-DD`, in UTC. */
export const dateOf = (date: Date) => date.toISOString().slice(0, 10);

/** The date a number of days after another, both as `YYYY-MM-DD`. */
export const addDays = (date: string, days: number) =>
  dateOf(new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS));

/**
 * Where an asset stands on its rights. The last day of use is `expires_at`, so an asset expires
 * the day after. An expiry takes precedence over an unknown licence.
 */
export const rightsStatus = (
  asset: { expires_at: string | null; licence: AssetLicence },
  today: string
): AssetRightsStatus => {
  if (asset.expires_at !== null) {
    if (asset.expires_at < today) return 'expired';
    if (asset.expires_at <= addDays(today, ASSET_EXPIRY_WARNING_DAYS)) return 'expiring';
  }
  return asset.licence === 'unknown' ? 'unknown' : 'ok';
};
