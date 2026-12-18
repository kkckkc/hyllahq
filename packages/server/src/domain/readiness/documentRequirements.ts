import { addDays } from '@hyllahq/api-types/assetRights';
import { ASSET_EXPIRY_WARNING_DAYS } from '@hyllahq/api-types/assetsContract';
import type { DocumentStatus } from '@hyllahq/api-types/readinessContract';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import { effectiveDocumentRequirements } from '../entities/familyRules';
import type { DocumentRequirementDb } from '../requirements/db/requirementsDatabase';

/** A document a record has linked, as far as a requirement is concerned. */
export type DocumentEntry = {
  role_code: string;
  kind: string;
  expires_at: string | null;
  /** Whether the channel is held back from receiving it for want of rights. */
  expired: boolean;
  /** Whether it is held back for any other reason (hidden, replaced, limited to other channels). */
  held_back: boolean;
};

/** The documents (asset roles) a record needs for a channel, as its type and family require them. */
export const requiredDocumentRoles = (
  requirements: readonly DocumentRequirementDb[],
  entity: Pick<EntityDb, 'entity_type_id' | 'family_id'>,
  channel: string
) =>
  effectiveDocumentRequirements(
    requirements.filter(
      r => r.owner_kind === 'entity_type' && r.owner_id === entity.entity_type_id
    ),
    requirements.filter(r => r.owner_kind === 'family' && r.owner_id === entity.family_id)
  )
    .filter(r => r.channel === channel)
    .map(r => r.role_code);

/**
 * Whether a record has a document in the role that the channel can be sent. Missing when it has no
 * usable one, expired when the only ones it has are past their last day of use, expiring when every
 * usable one ends within the warning period (with the latest of those days), ok otherwise.
 */
export const documentStatus = (
  entries: readonly DocumentEntry[],
  role: string,
  today: string
): { status: DocumentStatus | 'ok'; expires: string | null } => {
  const inRole = entries.filter(entry => entry.role_code === role && entry.kind === 'document');
  const valid = inRole.filter(entry => !entry.expired && !entry.held_back);
  if (valid.length === 0) {
    const expired = inRole.filter(entry => entry.expired).map(entry => entry.expires_at ?? '');
    return expired.length > 0
      ? { status: 'expired', expires: expired.toSorted().at(-1) ?? null }
      : { status: 'missing', expires: null };
  }
  const limit = addDays(today, ASSET_EXPIRY_WARNING_DAYS);
  if (valid.every(entry => entry.expires_at !== null && entry.expires_at <= limit)) {
    return {
      status: 'expiring',
      expires:
        valid
          .map(entry => entry.expires_at ?? '')
          .toSorted()
          .at(-1) ?? null
    };
  }
  return { status: 'ok', expires: null };
};
