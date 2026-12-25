import { addDays } from '@hyllahq/api-types/assetRights';
import { ASSET_EXPIRY_WARNING_DAYS, type AssetKind } from '@hyllahq/api-types/assetsContract';
import type { AssetRequirementStatus } from '@hyllahq/api-types/readinessContract';
import type { ChannelDelivery } from '../assets/channelAssetService';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import { effectiveAssetRequirements } from '../entities/familyRules';
import type {
  AssetRequirementDb,
  AssetRequirementKey
} from '../requirements/db/requirementsDatabase';

/** An asset a record has linked, as far as a requirement is concerned. */
export type AssetEntry = {
  asset_id: string;
  role_code: string;
  kind: AssetKind;
  expires_at: string | null;
  /** Whether the channel is held back from receiving it for want of rights. */
  expired: boolean;
  /** Whether it is held back for any other reason (hidden, replaced, limited to other channels). */
  held_back: boolean;
};

/** The assets of a delivery as requirements see them; one that waits for a rendition counts. */
export const assetEntriesOf = (entries: ChannelDelivery['entries']): AssetEntry[] =>
  entries.map(({ asset, link, reason }) => ({
    asset_id: asset.id,
    role_code: link.role_code,
    kind: asset.kind,
    expires_at: asset.expires_at,
    expired: reason === 'rights_expired',
    held_back: reason !== null && reason !== 'rights_expired' && reason !== 'rendition_pending'
  }));

/** The assets a record needs for a channel, as its type and family require them. */
export const requiredAssets = (
  requirements: readonly AssetRequirementDb[],
  entity: Pick<EntityDb, 'entity_type_id' | 'family_id'>,
  channel: string
) => {
  const inChannel = requirements.filter(r => r.channel === channel);
  return effectiveAssetRequirements(
    inChannel.filter(r => r.owner_kind === 'entity_type' && r.owner_id === entity.entity_type_id),
    inChannel.filter(r => r.owner_kind === 'family' && r.owner_id === entity.family_id)
  );
};

/** Sorts after every date, for an asset that does not expire. */
const NEVER = '9999-12-31';

/**
 * Whether a record has the assets a requirement asks for, counting each asset once. Expired when
 * there would be enough with those past their last day of use, missing when not even then, expiring
 * when too few are left after the warning period, ok otherwise. `expires` is the day after which too
 * few are left, and `found` how many the channel can be sent now.
 */
export const assetStatus = (
  entries: readonly AssetEntry[],
  required: Pick<AssetRequirementKey, 'role_code' | 'kind' | 'min_count'>,
  today: string
): { status: AssetRequirementStatus | 'ok'; expires: string | null; found: number } => {
  const usable = new Map<string, string>();
  const withExpired = new Map<string, string>();
  for (const entry of entries) {
    if (entry.role_code !== required.role_code || entry.kind !== required.kind) continue;
    if (entry.held_back) continue;
    withExpired.set(entry.asset_id, entry.expires_at ?? NEVER);
    if (!entry.expired) usable.set(entry.asset_id, entry.expires_at ?? NEVER);
  }
  /** The last day on which enough of the assets can still be used; undefined when too few. */
  const enoughUntil = (assets: Map<string, string>) =>
    [...assets.values()].toSorted().toReversed()[required.min_count - 1];

  const found = usable.size;
  const until = enoughUntil(usable);
  if (until === undefined) {
    const ended = enoughUntil(withExpired);
    return ended === undefined
      ? { status: 'missing', expires: null, found }
      : { status: 'expired', expires: ended, found };
  }
  return until <= addDays(today, ASSET_EXPIRY_WARNING_DAYS)
    ? { status: 'expiring', expires: until, found }
    : { status: 'ok', expires: null, found };
};
