import { oc } from '@orpc/contract';
import { z } from 'zod';
import { capabilitySchema, workspaceRoleSchema } from './permissions';

const workspaceSchema = z.object({
  id: z.string().describe('Stable identifier, used in API paths'),
  name: z.string(),
  created_at: z.string(),
  roles: z.array(workspaceRoleSchema).describe('The roles the current user holds here'),
  capabilities: z.array(capabilitySchema).describe('What the current user may do here')
});

/** The workspaces the current user can use: all for administrators, otherwise those they hold a role in. */
export const workspacesContract = {
  workspaces: {
    list: oc.route({ method: 'GET', path: '/workspaces' }).output(z.array(workspaceSchema))
  }
};

export type Workspace = z.infer<typeof workspaceSchema>;
