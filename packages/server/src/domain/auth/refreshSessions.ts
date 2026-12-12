import { createHash, randomUUID } from 'node:crypto';
import type { TokenPair } from '@hyllahq/api-types/authContract';
import type { TokenService } from '../../auth/tokenService';
import { isDevUserSwitcherEnabled, type ServerConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import type { RefreshSessionDb, SessionOrigin } from './db/authDatabase';

export type RefreshRotationResult =
  | { status: 'rotated'; tokens: TokenPair }
  | { status: 'invalid' }
  | { status: 'reused' };

export const hashRefreshToken = (token: string) =>
  createHash('sha256').update(token, 'utf8').digest('hex');

const buildSession = (
  tokens: TokenService,
  userId: string,
  origin: SessionOrigin,
  issuedAt: Date,
  familyId?: string
) => {
  const id = randomUUID();
  // The first row is the stable record for switched sessions across refresh rotations.
  const family = familyId ?? id;
  const pair: TokenPair = {
    token_type: 'Bearer',
    access_token: tokens.sign({
      sub: userId,
      type: 'access',
      ...(origin === 'dev-switcher' ? { devSwitcherFamilyId: family } : {})
    }),
    refresh_token: tokens.sign({ sub: userId, type: 'refresh' }),
    expires_in: tokens.expirySeconds('access')
  };
  const session: RefreshSessionDb = {
    id,
    family_id: family,
    user_id: userId,
    origin,
    token_hash: hashRefreshToken(pair.refresh_token),
    issued_at: issuedAt,
    expires_at: new Date(issuedAt.getTime() + tokens.expirySeconds('refresh') * 1000),
    consumed_at: null,
    replaced_by: null,
    revoked_at: null
  };
  return { pair, session };
};

export const issueTokenPair = async (
  db: DatabaseAdapter,
  tokens: TokenService,
  userId: string,
  origin: SessionOrigin
) => {
  const { pair, session } = buildSession(tokens, userId, origin, new Date());
  await db.auth.createRefreshSession(session);
  return pair;
};

export const revokeDisabledDevSwitcherSessions = async (
  db: DatabaseAdapter,
  config: ServerConfig
) => {
  if (!isDevUserSwitcherEnabled(config)) await db.auth.revokeDevSwitcherRefreshSessions(new Date());
};

export const isActiveDevSwitcherSession = async (
  db: DatabaseAdapter,
  userId: string,
  familyId: string
) => {
  const root = await db.auth.getRefreshSessionById(familyId);
  return root?.origin === 'dev-switcher' && root.user_id === userId && root.revoked_at === null;
};

/**
 * Exchanges a refresh token for a new pair. Each token works once: presenting a used one again
 * is treated as theft and revokes every session descended from the same login.
 */
export const rotateRefreshToken = async (
  db: DatabaseAdapter,
  tokens: TokenService,
  refreshToken: string,
  userId: string,
  devUserSwitcherEnabled: boolean
): Promise<RefreshRotationResult> => {
  const now = new Date();
  const tokenHash = hashRefreshToken(refreshToken);

  return db.core.transaction<RefreshRotationResult>(async tx => {
    const current = await tx.auth.getRefreshSessionByTokenHash(tokenHash);
    if (!current || current.expires_at <= now || current.user_id !== userId) {
      return { status: 'invalid' };
    }
    if (
      current.origin === 'dev-switcher' &&
      (!devUserSwitcherEnabled ||
        !(await isActiveDevSwitcherSession(tx, userId, current.family_id)))
    ) {
      return { status: 'invalid' };
    }

    const { pair, session: next } = buildSession(
      tokens,
      userId,
      current.origin,
      now,
      current.family_id
    );
    const claimed = await tx.auth.consumeRefreshSession(current.id, now, next.id);
    if (!claimed) {
      await tx.auth.revokeRefreshSessionFamily(current.family_id, now);
      return { status: 'reused' };
    }

    await tx.auth.createRefreshSession(next);
    return { status: 'rotated', tokens: pair };
  });
};

export const revokeRefreshToken = async (db: DatabaseAdapter, refreshToken: string) => {
  const session = await db.auth.getRefreshSessionByTokenHash(hashRefreshToken(refreshToken));
  if (session) {
    await db.auth.revokeRefreshSessionFamily(session.family_id, new Date());
  }
};
