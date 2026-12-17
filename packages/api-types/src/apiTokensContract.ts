import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { CAPABILITIES } from './permissions';

/** The prefix that tells an API token from a session token. */
export const API_TOKEN_PREFIX = 'hqt_';

export const apiTokenSchema = z.object({
  id: z.string(),
  name: z.string(),
  workspace: z.string(),
  capabilities: z.array(z.enum(CAPABILITIES)),
  catalogs: z.array(z.string()).describe('Limits records to these catalogs; empty for all'),
  locales: z.array(z.string()).describe('Limits values to these locales; empty for all'),
  attribute_groups: z
    .array(z.string())
    .describe('Limits values to attributes in these groups (ids); empty for all'),
  propose_only: z
    .boolean()
    .describe('Reads and proposes changes for approval, and writes nothing directly'),
  prefix: z.string().describe('The start of the token, to tell tokens apart'),
  created_at: z.string(),
  expires_at: z.string().nullable(),
  last_used_at: z.string().nullable(),
  last_used_ip: z.string().nullable(),
  revoked_at: z.string().nullable()
});

export const createdApiTokenSchema = apiTokenSchema.extend({
  token: z.string().describe('The secret. It is shown once and cannot be retrieved later')
});

/** What a new token asks for: a subset of what its owner may do in the workspace. */
export const apiTokenRequestShape = {
  name: z.string().trim().min(1).max(100),
  capabilities: z.array(z.enum(CAPABILITIES)).min(1),
  catalogs: z.array(z.string()).default([]),
  locales: z.array(z.string()).default([]),
  attribute_groups: z.array(z.string()).default([]),
  propose_only: z
    .boolean()
    .default(false)
    .describe(
      'Refuses every direct write; values can only be proposed as change requests. Needs ' +
        'data.edit and allows no other capability than workspace.view and data.view'
    ),
  expires_at: z.iso.datetime().nullable().default(null)
};

/**
 * Tokens let a system sign in without a person. They belong to the user who creates them and
 * can only be managed from a signed in session, never with a token.
 */
export const apiTokensContract = {
  apiTokens: {
    list: oc
      .meta(access('session'))
      .route({ method: 'GET', path: '/auth/tokens' })
      .output(z.array(apiTokenSchema)),
    create: oc
      .meta(access('session'))
      .route({ method: 'POST', path: '/auth/tokens', successStatus: 201 })
      .input(z.object({ workspace: z.string(), ...apiTokenRequestShape }))
      .output(createdApiTokenSchema),
    revoke: oc
      .meta(access('session'))
      .route({ method: 'DELETE', path: '/auth/tokens/{id}' })
      .input(z.object({ id: z.string() }))
      .output(z.object({ ok: z.boolean() }))
  }
};

export type ApiToken = z.infer<typeof apiTokenSchema>;
export type CreatedApiToken = z.infer<typeof createdApiTokenSchema>;
