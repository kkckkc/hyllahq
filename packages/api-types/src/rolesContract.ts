import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { capabilitySchema } from './permissions';

const workspaceParam = z.object({ workspace: z.string() });
const roleParams = workspaceParam.extend({ role: z.string() });
const label = z.string().trim().min(1).max(80);
const description = z.string().trim().max(300);
const capabilities = z.array(capabilitySchema).min(1);

export const roleSchema = z.object({
  id: z.string(),
  label: z.string(),
  description: z.string(),
  is_system: z.boolean().describe('Standard roles are the same in every workspace and fixed'),
  capabilities: z.array(capabilitySchema),
  member_count: z.number().int().describe('How many users hold the role in this workspace')
});

/** A role is a set of capabilities. Workspace admins define their own next to the standard ones. */
export const rolesContract = {
  roles: {
    list: oc
      .meta(access({ capability: 'members.manage' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/roles' })
      .input(workspaceParam)
      .output(z.array(roleSchema)),
    create: oc
      .meta(access({ capability: 'members.manage' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/roles',
        successStatus: 201
      })
      .input(
        workspaceParam.extend({
          label,
          description: description.default(''),
          capabilities
        })
      )
      .output(roleSchema),
    update: oc
      .meta(access({ capability: 'members.manage' }))
      .route({
        method: 'PATCH',
        path: '/workspaces/{workspace}/roles/{role}',
        description: 'Only custom roles. Fields left out are kept'
      })
      .input(
        roleParams.extend({
          label: label.optional(),
          description: description.optional(),
          capabilities: capabilities.optional()
        })
      )
      .output(roleSchema),
    delete: oc
      .meta(access({ capability: 'members.manage' }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/roles/{role}',
        description: 'Only a custom role nobody holds'
      })
      .input(roleParams)
      .output(z.object({ ok: z.boolean() }))
  }
};

export type Role = z.infer<typeof roleSchema>;
