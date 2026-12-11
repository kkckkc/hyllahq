import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { apiTokenRequestShape, apiTokenSchema, createdApiTokenSchema } from './apiTokensContract';
import { scopedRoleSchema } from './membersContract';

const workspaceParam = z.object({ workspace: z.string() });
const accountParams = workspaceParam.extend({ id: z.string() });

const serviceAccountSchema = z.object({
  id: z.string().describe('The user id of the account, as in members, history and provenance'),
  username: z.string().describe('Generated; a service account cannot sign in with it'),
  display_name: z.string(),
  is_active: z.boolean().describe('False when deactivated: its tokens are refused'),
  roles: z
    .array(z.string())
    .describe('Ids of the roles the account holds for the whole workspace, see `roles.list`'),
  scoped_roles: z
    .array(scopedRoleSchema)
    .describe('Roles the account holds only for some catalogs, locales and/or attribute groups'),
  active_tokens: z.number().int().describe('Tokens that are neither revoked nor expired'),
  last_used_at: z.string().nullable().describe('The latest use of any of its tokens'),
  created_at: z.string()
});

// A service account holds its roles like any member; members.set changes them later
const grantsShape = {
  roles: z.array(z.string()).default([]),
  scoped_roles: z.array(scopedRoleSchema).default([])
};

/** Managing them is for workspace administrators, signed in as a person, never with a token. */
const manage = access({ capability: 'members.manage', session: true });

/**
 * Service accounts are members of one workspace that are not people: systems such as an ERP or a
 * webshop. They have no password and sign in only with the API tokens administrators issue for
 * them, so an integration does not depend on the person who set it up. They are deactivated
 * rather than deleted, so history keeps its actors.
 */
export const serviceAccountsContract = {
  serviceAccounts: {
    list: oc
      .meta(manage)
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/service-accounts'
      })
      .input(workspaceParam)
      .output(z.array(serviceAccountSchema)),
    create: oc
      .meta(manage)
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/service-accounts',
        successStatus: 201,
        description: 'Creates the account as a member of the workspace with the given roles'
      })
      .input(
        workspaceParam.extend({
          display_name: z.string().trim().min(1).max(100),
          ...grantsShape
        })
      )
      .output(serviceAccountSchema),
    update: oc
      .meta(manage)
      .route({
        method: 'PATCH',
        path: '/workspaces/{workspace}/service-accounts/{id}',
        description: 'Renames, deactivates or reactivates the account'
      })
      .input(
        accountParams.extend({
          display_name: z.string().trim().min(1).max(100).optional(),
          is_active: z.boolean().optional()
        })
      )
      .output(serviceAccountSchema),
    listTokens: oc
      .meta(manage)
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/service-accounts/{id}/tokens'
      })
      .input(accountParams)
      .output(z.array(apiTokenSchema)),
    createToken: oc
      .meta(manage)
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/service-accounts/{id}/tokens',
        successStatus: 201,
        description: 'Issues a token for the account; it carries no more than the account holds'
      })
      .input(accountParams.extend(apiTokenRequestShape))
      .output(createdApiTokenSchema),
    revokeToken: oc
      .meta(manage)
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/service-accounts/{id}/tokens/{token_id}'
      })
      .input(accountParams.extend({ token_id: z.string() }))
      .output(z.object({ ok: z.boolean() }))
  }
};

export type ServiceAccount = z.infer<typeof serviceAccountSchema>;
