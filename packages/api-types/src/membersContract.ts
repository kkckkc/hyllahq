import { oc } from '@orpc/contract';
import { access } from './accessMeta';
import { z } from 'zod';

const workspaceParam = z.object({ workspace: z.string() });
const userParam = workspaceParam.extend({ user_id: z.string() });

export const scopedRoleSchema = z
  .object({
    role: z.string().describe('Id of the role'),
    catalogs: z
      .array(z.string())
      .default([])
      .describe('Codes of the catalogs the role is limited to; empty for all'),
    locales: z
      .array(z.string())
      .default([])
      .describe('Codes of the locales the role is limited to; empty for all'),
    attribute_groups: z
      .array(z.string())
      .default([])
      .describe('Ids of the attribute groups the role is limited to; empty for all')
  })
  .refine(
    scope =>
      scope.catalogs.length > 0 || scope.locales.length > 0 || scope.attribute_groups.length > 0,
    {
      message: 'A limited role needs at least one catalog, locale or attribute group'
    }
  );

const memberSchema = z.object({
  user_id: z.string(),
  username: z.string(),
  display_name: z.string(),
  email: z.string().nullable(),
  is_active: z.boolean(),
  kind: z
    .enum(['person', 'service'])
    .describe('A person, or a service account that signs in only with API tokens'),
  roles: z
    .array(z.string())
    .describe('Ids of the roles the user holds for the whole workspace, see `roles.list`'),
  scoped_roles: z
    .array(scopedRoleSchema)
    .describe('Roles the user holds only for some catalogs, locales and/or attribute groups'),
  created_at: z.string()
});

const candidateSchema = z.object({
  id: z.string(),
  username: z.string(),
  display_name: z.string(),
  email: z.string().nullable()
});

/** Users are global. A workspace has the users that hold at least one role in it. */
export const membersContract = {
  members: {
    list: oc
      .meta(access({ capability: 'members.manage' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/members' })
      .input(workspaceParam)
      .output(z.array(memberSchema)),
    candidates: oc
      .meta(access({ capability: 'members.manage' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/member-candidates'
      })
      .input(workspaceParam.extend({ query: z.string().max(100).default('') }))
      .output(z.array(candidateSchema)),
    /**
     * Adds the user to the workspace, or replaces their roles there. A role is held either for the
     * whole workspace (`roles`) or limited to catalogs, locales or attribute groups (`scoped_roles`), not both; at least one is
     * needed. Only roles that are about records can be limited.
     */
    set: oc
      .meta(access({ capability: 'members.manage' }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/members/{user_id}'
      })
      .input(
        userParam.extend({
          roles: z.array(z.string()).default([]),
          scoped_roles: z.array(scopedRoleSchema).default([])
        })
      )
      .output(memberSchema),
    remove: oc
      .meta(access({ capability: 'members.manage' }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/members/{user_id}'
      })
      .input(userParam)
      .output(z.object({ ok: z.boolean() }))
  }
};

export type WorkspaceMember = z.infer<typeof memberSchema>;
export type MemberCandidate = z.infer<typeof candidateSchema>;
