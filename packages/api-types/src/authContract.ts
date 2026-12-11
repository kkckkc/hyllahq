import { oc } from '@orpc/contract';
import { access } from './accessMeta';
import { z } from 'zod';
import { newPasswordSchema } from './usersContract';

/** What the login screen needs to know about the active auth provider. */
const authConfigSchema = z.object({
  mode: z.string(),
  kind: z.enum(['password'])
});

const tokenPairSchema = z.object({
  token_type: z.literal('Bearer'),
  access_token: z.string(),
  refresh_token: z.string(),
  expires_in: z.number().describe('Access token lifetime in seconds')
});

const currentUserSchema = z.object({
  id: z.string(),
  username: z.string(),
  email: z.string().nullable(),
  display_name: z.string(),
  auth_provider: z.string(),
  is_admin: z.boolean(),
  can_change_password: z
    .boolean()
    .describe('False when an external identity provider owns the account'),
  can_manage_users: z.boolean().describe('True for administrators when users are managed here')
});

// Browsers send the refresh token as a cookie; the body is for non-browser clients
const refreshTokenInputSchema = z.object({ refresh_token: z.string().optional() }).optional();

export const authPublicContract = {
  auth: {
    config: oc
      .meta(access('public'))
      .route({ method: 'GET', path: '/auth/config' })
      .output(authConfigSchema),
    login: oc
      .meta(access('public'))
      .route({ method: 'POST', path: '/auth/login' })
      .input(
        z.object({
          username: z.string().min(1).max(254),
          password: z.string().min(1).max(1024)
        })
      )
      .output(tokenPairSchema),
    refresh: oc
      .meta(access('public'))
      .route({ method: 'POST', path: '/auth/refresh' })
      .input(refreshTokenInputSchema)
      .output(tokenPairSchema),
    logout: oc
      .meta(access('public'))
      .route({ method: 'POST', path: '/auth/logout' })
      .input(refreshTokenInputSchema)
      .output(z.object({ ok: z.boolean() }))
  }
};

export const authProtectedContract = {
  session: {
    me: oc
      .meta(access('session'))
      .route({ method: 'GET', path: '/auth/me' })
      .output(currentUserSchema),
    changePassword: oc
      .meta(access('session'))
      .route({ method: 'POST', path: '/auth/password' })
      .input(
        z.object({
          current_password: z.string().min(1).max(1024),
          new_password: newPasswordSchema
        })
      )
      .output(tokenPairSchema)
  }
};

export type AuthConfig = z.infer<typeof authConfigSchema>;
export type CurrentUser = z.infer<typeof currentUserSchema>;
export type TokenPair = z.infer<typeof tokenPairSchema>;
