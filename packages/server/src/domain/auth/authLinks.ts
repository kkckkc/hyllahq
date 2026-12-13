import { createHash, randomBytes } from 'node:crypto';

export const INVITE_TTL_MS = 7 * 86_400_000;
export const PASSWORD_RESET_TTL_MS = 30 * 60_000;

/** The secret in an emailed link. Only its hash is stored, so it exists in the email alone. */
export const createLinkToken = () => randomBytes(32).toString('base64url');

export const hashLinkToken = (token: string) =>
  createHash('sha256').update(token, 'utf8').digest('hex');
