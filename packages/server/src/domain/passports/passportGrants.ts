import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  AUDIENCE_ACCESS,
  type PassportAudience,
  type RestrictedAccessLevel
} from '@hyllahq/api-types/passportAccess';
import type { PassportGrant } from '@hyllahq/api-types/passportContract';
import type { DatabaseAdapter } from '../../db/database';
import type { PassportGrantDb } from './db/passportDatabase';

const CODE_PREFIX = 'hpa_';
const DISPLAY_LENGTH = CODE_PREFIX.length + 6;

/** Codes are random, so a fast hash is enough and they cannot be guessed. */
const hashOf = (code: string) => createHash('sha256').update(code).digest('hex');

export const toPassportGrant = (grant: PassportGrantDb): PassportGrant => ({
  id: grant.id,
  name: grant.name,
  audience: grant.audience,
  records: grant.record_ids,
  prefix: grant.prefix,
  created_at: grant.created_at.toISOString(),
  expires_at: grant.expires_at.toISOString(),
  last_used_at: grant.last_used_at?.toISOString() ?? null,
  revoked_at: grant.revoked_at?.toISOString() ?? null
});

/** A new grant, and its code, which is not stored. */
export const newGrant = (
  request: Pick<
    PassportGrantDb,
    'workspace_id' | 'channel_code' | 'name' | 'record_ids' | 'expires_at' | 'created_by'
  > & { audience: PassportAudience }
): { grant: PassportGrantDb; code: string } => {
  const code = `${CODE_PREFIX}${randomBytes(32).toString('base64url')}`;
  return {
    code,
    grant: {
      ...request,
      id: randomUUID(),
      code_hash: hashOf(code),
      prefix: code.slice(0, DISPLAY_LENGTH),
      created_at: new Date(),
      last_used_at: null,
      revoked_at: null
    }
  };
};

/** What the code opens of the passport, or null when it does not hold for it (any more). */
export const readerOf = async (
  db: DatabaseAdapter,
  code: string,
  passport: { workspace: string; channel: string; record: string }
): Promise<{ grantId: string; levels: readonly RestrictedAccessLevel[] } | null> => {
  if (!code.startsWith(CODE_PREFIX)) return null;
  const grant = await db.passports.getGrantByHash(hashOf(code));
  if (
    grant === null ||
    grant.revoked_at !== null ||
    grant.expires_at <= new Date() ||
    grant.workspace_id !== passport.workspace ||
    grant.channel_code !== passport.channel ||
    (grant.record_ids.length > 0 && !grant.record_ids.includes(passport.record))
  ) {
    return null;
  }
  return { grantId: grant.id, levels: AUDIENCE_ACCESS[grant.audience] ?? [] };
};
