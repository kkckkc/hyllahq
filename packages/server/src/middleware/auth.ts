import type { Capability } from '@hyllahq/api-types/permissions';
import { defineHandler, getCookie, type H3Event, HTTPError } from 'h3';
import type { TokenService } from '../auth/tokenService';
import type { AuthDatabase, UserDbResult } from '../domain/auth/db/authDatabase';
import { ACCESS_TOKEN_COOKIE } from '../utils/cookies';

export type AuthenticatedEvent = H3Event & {
  context: {
    user: UserDbResult;
    /** What the user may do in the workspace of the request path, if it has one */
    capabilities?: ReadonlySet<Capability>;
  };
};

const extractToken = (event: H3Event) => {
  const header = event.req.headers.get('authorization');
  if (header?.startsWith('Bearer ')) return header.substring(7);
  return getCookie(event, ACCESS_TOKEN_COOKIE);
};

const unauthorized = (message: string) => new HTTPError({ status: 401, message });

export const createAuthMiddleware = (db: AuthDatabase, tokenService: TokenService) =>
  defineHandler(async event => {
    const token = extractToken(event);
    if (!token) throw unauthorized('Missing access token');

    const claims = tokenService.verify(token);
    if (claims?.type !== 'access') throw unauthorized('Invalid or expired token');

    const user = await db.getUser(claims.sub);
    if (!user?.is_active) throw unauthorized('User not found or inactive');

    event.context['user'] = user;
  });
