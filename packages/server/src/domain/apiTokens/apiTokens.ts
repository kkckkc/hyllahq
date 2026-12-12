import { createHash, randomBytes } from 'node:crypto';
import { API_TOKEN_PREFIX } from '@hyllahq/api-types/apiTokensContract';

/** How much of the secret is kept in the clear, to tell tokens apart. */
const DISPLAY_LENGTH = API_TOKEN_PREFIX.length + 6;

/** Tokens are random, so a fast hash is enough and lets a request find its token by the hash. */
export const hashApiToken = (secret: string) => createHash('sha256').update(secret).digest('hex');

export const isApiToken = (secret: string) => secret.startsWith(API_TOKEN_PREFIX);

export const generateApiToken = () => {
  const secret = `${API_TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;
  return {
    secret,
    hash: hashApiToken(secret),
    prefix: secret.slice(0, DISPLAY_LENGTH)
  };
};
