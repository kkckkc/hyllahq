import { oc } from '@orpc/contract';
import { access } from './accessMeta';
import { z } from 'zod';
import { capabilitySchema } from './permissions';

const workspaceSchema = z.object({
  id: z.string().describe('Stable identifier, used in API paths'),
  name: z.string(),
  created_at: z.string(),
  roles: z.array(z.string()).describe('Ids of the roles the current user holds here'),
  capabilities: z
    .array(capabilitySchema)
    .describe('What the current user may do in the workspace as a whole'),
  grants: z
    .array(
      z.object({
        capabilities: z.array(capabilitySchema),
        catalogs: z.array(z.string()).describe('Empty when the grant covers the whole workspace'),
        locales: z.array(z.string()).describe('Empty when the grant covers all locales'),
        attribute_groups: z
          .array(z.string())
          .describe('Ids of attribute groups; empty when the grant covers all attributes')
      })
    )
    .describe('What the current user holds, to run the same permission check as the server')
});

/** The workspaces the current user can use: all for administrators, otherwise those they hold a role in. */
export const workspacesContract = {
  workspaces: {
    list: oc
      .meta(access('session'))
      .route({ method: 'GET', path: '/workspaces' })
      .output(z.array(workspaceSchema))
  }
};

export type Workspace = z.infer<typeof workspaceSchema>;
