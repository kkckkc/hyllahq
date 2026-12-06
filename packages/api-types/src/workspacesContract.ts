import { oc } from '@orpc/contract';
import { z } from 'zod';

const workspaceSchema = z.object({
  id: z.string().describe('Stable identifier, used in API paths'),
  name: z.string(),
  created_at: z.string()
});

/** Until workspace membership exists, every signed in user can use every workspace. */
export const workspacesContract = {
  workspaces: {
    list: oc.route({ method: 'GET', path: '/workspaces' }).output(z.array(workspaceSchema))
  }
};

export type Workspace = z.infer<typeof workspaceSchema>;
