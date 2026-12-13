import { passwordProblem, unmetPasswordRules } from '@hyllahq/api-types/passwordPolicy';
import { ORPCError } from '@orpc/server';
import type { PasswordHasher } from '../../auth/passwordHasher';
import type { DatabaseAdapter } from '../../db/database';
import { passwordChangedEmailJob, passwordResetEmailJob } from '../email/emailJobs';
import { enqueueJob } from '../jobs/enqueueJob';
import { hashLinkToken } from './authLinks';
import type { UserDbResult } from './db/authDatabase';
import { countResetRequest } from './loginProtection';
import { recordSecurityEvent } from './securityEvents';

/**
 * Queues the reset email. It does not look the account up, so neither the answer nor the time it
 * takes tells whether there is one.
 */
export const requestPasswordReset = async (db: DatabaseAdapter, email: string, ipKey: string) => {
  const result = await countResetRequest(db, email, ipKey);
  if (result.status === 'send') await enqueueJob(db, passwordResetEmailJob, { email });
  return result;
};

/** The reset behind a link and whose it is, if it can still be used. */
export const openPasswordReset = async (db: DatabaseAdapter, token: string) => {
  const reset = await db.auth.getPasswordResetByTokenHash(hashLinkToken(token));
  if (!reset || reset.consumed_at || reset.expires_at <= new Date()) return null;
  const user = await db.auth.getUser(reset.user_id);
  if (!user?.is_active || user.auth_provider !== 'local') return null;
  return { reset, user };
};

export const completePasswordReset = async (
  db: DatabaseAdapter,
  passwordHasher: PasswordHasher,
  input: { token: string; password: string; sign_out_others: boolean },
  ipKey: string
): Promise<UserDbResult> => {
  const unavailable = () =>
    new ORPCError('NOT_FOUND', { message: 'This reset link is no longer valid' });
  const found = await openPasswordReset(db, input.token);
  if (!found) throw unavailable();
  const { reset, user } = found;

  const unmet = unmetPasswordRules(input.password, [user.username, user.display_name, user.email]);
  if (unmet.length > 0) {
    throw new ORPCError('BAD_REQUEST', { message: passwordProblem(unmet) });
  }
  const passwordHash = await passwordHasher.hash(input.password);

  await db.core.transaction(async tx => {
    const now = new Date();
    if (!(await tx.auth.consumePasswordReset(reset.id, now))) throw unavailable();
    await tx.auth.consumeUserPasswordResets(user.id, now);
    await tx.auth.updateUser(user.id, { password_hash: passwordHash }, now);
    if (input.sign_out_others) await tx.auth.revokeUserRefreshSessions(user.id, now);
    // Whoever holds the mailbox is not to be kept out by earlier failed attempts
    await tx.auth.deleteThrottle(`account:user:${user.id}`);
    await tx.auth.deleteThrottle(`pair:user:${user.id}|${ipKey}`);
    await enqueueJob(tx, passwordChangedEmailJob, { userId: user.id });
  });
  await recordSecurityEvent(db, {
    type: 'password_reset_completed',
    username: user.username,
    user_id: user.id,
    client_ip: null
  });
  return user;
};
