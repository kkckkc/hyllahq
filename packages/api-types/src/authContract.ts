import { oc } from '@orpc/contract';
import { access } from './accessMeta';
import { z } from 'zod';
import { newPasswordSchema } from './usersContract';
import { formatLocaleSchema, timeZoneSchema, uiLanguageSchema } from './preferences';

/** What the login screen needs to know about the active auth provider. */
const authConfigSchema = z.object({
  mode: z.string(),
  kind: z.enum(['password', 'redirect']),
  provider_name: z.string().optional().describe('What the single sign-on button is named after'),
  email_enabled: z
    .boolean()
    .describe('Whether email can be sent, so that invites and password reset are offered')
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
  can_manage_users: z.boolean().describe('True for administrators when users are managed here'),
  supplier_only: z
    .boolean()
    .describe('Belongs to a supplier and has no access to a workspace: for the supplier portal'),
  ui_language: uiLanguageSchema.nullable().describe('Interface language; null until chosen'),
  time_zone: z.string().nullable().describe('IANA time zone name; null until chosen'),
  format_locale: formatLocaleSchema
    .nullable()
    .describe('How numbers and dates are written; null until chosen')
});

const tokenSchema = z.string().min(1).max(256).describe('The secret from the emailed link');

const inviteDetailsSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('valid'),
    email: z.string(),
    workspace_name: z.string(),
    invited_by: z.string(),
    invited_at: z.string(),
    expires_at: z.string(),
    roles: z.array(
      z.object({
        label: z.string(),
        limited: z.boolean().describe('Held only for some catalogs, locales or attribute groups')
      })
    ),
    has_account: z.boolean().describe('Accept by signing in instead of creating an account')
  }),
  z.object({ status: z.enum(['expired', 'unavailable']) })
]);

const passwordResetDetailsSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('valid'), email: z.string() }),
  z.object({ status: z.literal('unavailable') })
]);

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
  },
  // Tokens travel in request bodies, so that they are not written to access logs
  invitations: {
    lookup: oc
      .meta(access('public'))
      .route({ method: 'POST', path: '/auth/invites/lookup' })
      .input(z.object({ token: tokenSchema }))
      .output(inviteDetailsSchema),
    /** Creates the account of the invited person and signs them in. */
    accept: oc
      .meta(access('public'))
      .route({ method: 'POST', path: '/auth/invites/accept' })
      .input(
        z.object({
          token: tokenSchema,
          name: z.string().trim().min(1).max(254),
          password: newPasswordSchema
        })
      )
      .output(tokenPairSchema.extend({ workspace_id: z.string() })),
    decline: oc
      .meta(access('public'))
      .route({ method: 'POST', path: '/auth/invites/decline' })
      .input(z.object({ token: tokenSchema }))
      .output(z.object({ ok: z.boolean() }))
  },
  passwordReset: {
    /** Always succeeds, so that it does not tell whether there is an account. */
    request: oc
      .meta(access('public'))
      .route({ method: 'POST', path: '/auth/password-reset' })
      .input(z.object({ email: z.string().trim().toLowerCase().min(3).max(254) }))
      .output(z.object({ ok: z.boolean() })),
    lookup: oc
      .meta(access('public'))
      .route({ method: 'POST', path: '/auth/password-reset/lookup' })
      .input(z.object({ token: tokenSchema }))
      .output(passwordResetDetailsSchema),
    /** Sets the password and signs in. */
    complete: oc
      .meta(access('public'))
      .route({ method: 'POST', path: '/auth/password-reset/complete' })
      .input(
        z.object({
          token: tokenSchema,
          password: newPasswordSchema,
          sign_out_others: z.boolean().default(true)
        })
      )
      .output(tokenPairSchema)
  }
};

export const authProtectedContract = {
  session: {
    me: oc
      .meta(access('session'))
      .route({ method: 'GET', path: '/auth/me' })
      .output(currentUserSchema),
    updatePreferences: oc
      .meta(access('session'))
      .route({
        method: 'PATCH',
        path: '/auth/me/preferences',
        description: "Changes the signed in user's language, time zone and formats"
      })
      .input(
        z.object({
          ui_language: uiLanguageSchema.optional(),
          time_zone: timeZoneSchema.optional(),
          format_locale: formatLocaleSchema.optional()
        })
      )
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
      .output(tokenPairSchema),
    /** For an invited person who already has an account with that email address. */
    acceptInvite: oc
      .meta(access('session'))
      .route({ method: 'POST', path: '/auth/invites/accept-signed-in' })
      .input(z.object({ token: tokenSchema }))
      .output(z.object({ workspace_id: z.string() }))
  }
};

export type AuthConfig = z.infer<typeof authConfigSchema>;
export type CurrentUser = z.infer<typeof currentUserSchema>;
export type TokenPair = z.infer<typeof tokenPairSchema>;
export type InviteDetails = z.infer<typeof inviteDetailsSchema>;
