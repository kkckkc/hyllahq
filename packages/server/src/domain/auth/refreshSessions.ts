import { createHash, randomUUID } from 'node:crypto';
import type { TokenPair } from '@hyllahq/api-types/authContract';
import type { TokenService } from '../../auth/tokenService';
import type { DatabaseAdapter } from '../../db/database';
import type { RefreshSessionDb } from './db/authDatabase';

export type RefreshRotationResult =
  | { status: 'rotated'; tokens: TokenPair }
  | { status: 'invalid' }
  | { status: 'reused' };

export const hashRefreshToken = (token: string) =>
  createHash('sha256').update(token, 'utf8').digest('hex');

const generateTokenPair = (tokens: TokenService, userId: string): TokenPair => ({
  token_type: 'Bearer',
  access_token: tokens.sign({ sub: userId, type: 'access' }),
  refresh_token: tokens.sign({ sub: userId, type: 'refresh' }),
  expires_in: tokens.expirySeconds('access')
});

const buildSession = (
  tokens: TokenService,
  userId: string,
  pair: TokenPair,
  familyId: string,
  issuedAt: Date
): RefreshSessionDb => ({
  id: randomUUID(),
  family_id: familyId,
  user_id: userId,
  token_hash: hashRefreshToken(pair.refresh_token),
  issued_at: issuedAt,
  expires_at: new Date(issuedAt.getTime() + tokens.expirySeconds('refresh') * 1000),
  consumed_at: null,
  replaced_by: null,
  revoked_at: null
});

export const issueTokenPair = async (db: DatabaseAdapter, tokens: TokenService, userId: string) => {
  const pair = generateTokenPair(tokens, userId);
  await db.auth.createRefreshSession(buildSession(tokens, userId, pair, randomUUID(), new Date()));
  return pair;
};

/**
 * Exchanges a refresh token for a new pair. Each token works once: presenting a used one again
 * is treated as theft and revokes every session descended from the same login.
 */
export const rotateRefreshToken = async (
  db: DatabaseAdapter,
  tokens: TokenService,
  refreshToken: string,
  userId: string
): Promise<RefreshRotationResult> => {
  const now = new Date();
  const pair = generateTokenPair(tokens, userId);
  const tokenHash = hashRefreshToken(refreshToken);

  const status = await db.core.transaction(async tx => {
    const current = await tx.auth.getRefreshSessionByTokenHash(tokenHash);
    if (!current || current.expires_at <= now || current.user_id !== userId) {
      return 'invalid' as const;
    }

    const next = buildSession(tokens, userId, pair, current.family_id, now);
    const claimed = await tx.auth.consumeRefreshSession(current.id, now, next.id);
    if (!claimed) {
      await tx.auth.revokeRefreshSessionFamily(current.family_id, now);
      return 'reused' as const;
    }

    await tx.auth.createRefreshSession(next);
    return 'rotated' as const;
  });

  return status === 'rotated' ? { status, tokens: pair } : { status };
};

export const revokeRefreshToken = async (db: DatabaseAdapter, refreshToken: string) => {
  const session = await db.auth.getRefreshSessionByTokenHash(hashRefreshToken(refreshToken));
  if (session) {
    await db.auth.revokeRefreshSessionFamily(session.family_id, new Date());
  }
};
