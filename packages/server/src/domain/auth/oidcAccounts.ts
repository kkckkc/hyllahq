import { randomUUID } from 'node:crypto';
import type { RedirectAuthenticationResult } from '../../auth/authProvider';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import type { UserDbResult } from './db/authDatabase';
import { recordSecurityEvent } from './securityEvents';

/** What the identity provider says about the person signing in. */
export type OidcProfile = {
  issuer: string;
  subject: string;
  email?: string;
  emailVerified: boolean;
  name?: string;
  preferredUsername?: string;
};

const signIn = (user: UserDbResult): RedirectAuthenticationResult =>
  user.is_active ? { status: 'ok', user } : { status: 'inactive', username: user.username };

const link = async (tx: DatabaseAdapter, profile: OidcProfile, user: UserDbResult) =>
  tx.auth.createIdentity({
    issuer: profile.issuer,
    subject: profile.subject,
    user_id: user.id,
    created_at: new Date()
  });

const freeUsername = async (tx: DatabaseAdapter, wanted: string) => {
  let username = wanted;
  for (let suffix = 2; await tx.auth.getUserByUsername(username); suffix++) {
    username = `${wanted}-${suffix}`;
  }
  return username;
};

const resolve = async (
  tx: DatabaseAdapter,
  profile: OidcProfile
): Promise<RedirectAuthenticationResult> => {
  const known = await tx.auth.getIdentity(profile.issuer, profile.subject);
  if (known) return signIn((await tx.auth.getUser(known.user_id))!);

  // Only a verified address says anything about who this is
  const email = profile.emailVerified ? profile.email : undefined;
  const claimed = profile.email ? await tx.auth.getUserByEmail(profile.email) : null;
  if (claimed) {
    const refused = { status: 'account_exists', username: claimed.username } as const;
    if (!email || claimed.kind !== 'person') return refused;
    // Another subject of this issuer holds the account, such as a predecessor with the address
    const identities = await tx.auth.listUserIdentities(claimed.id);
    if (identities.some(identity => identity.issuer === profile.issuer)) return refused;
    if (!claimed.is_active) return signIn(claimed);
    await link(tx, profile, claimed);
    await recordSecurityEvent(tx, {
      type: 'identity_linked',
      username: claimed.username,
      user_id: claimed.id,
      client_ip: null
    });
    return signIn(claimed);
  }

  // An address in it that is not verified would block its owner from signing in by email
  const preferred = profile.preferredUsername?.includes('@')
    ? undefined
    : profile.preferredUsername;
  const username = await freeUsername(tx, email ?? preferred ?? profile.subject);
  const now = new Date();
  const created = await tx.auth.createUser({
    id: randomUUID(),
    username,
    email: email ?? null,
    display_name: profile.name ?? preferred ?? email ?? profile.subject,
    auth_provider: 'oidc',
    password_hash: null,
    is_active: true,
    is_admin: false,
    created_at: now,
    updated_at: now
  });
  await link(tx, profile, created);
  await recordSecurityEvent(tx, {
    type: 'user_created',
    username: created.username,
    user_id: created.id,
    client_ip: null
  });
  return signIn(created);
};

/**
 * The user an identity signs in as: the one it signed in as before, else the person with the same
 * verified email address, else a new user without access to any workspace.
 */
export const resolveOidcUser = async (db: DatabaseAdapter, profile: OidcProfile) => {
  const attempt = () => db.core.transaction(tx => resolve(tx, profile));
  try {
    return await attempt();
  } catch (error) {
    // Lost a race with another first sign-in; what that one made is found this time
    if (error instanceof DatabaseError && error.code === 'unique') return attempt();
    throw error;
  }
};
