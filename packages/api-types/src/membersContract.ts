import { oc } from '@orpc/contract';
import { z } from 'zod';
import { workspaceRoleSchema } from './permissions';

const workspaceParam = z.object({ workspace: z.string() });
const userParam = workspaceParam.extend({ user_id: z.string() });

const memberSchema = z.object({
  user_id: z.string(),
  username: z.string(),
  display_name: z.string(),
  email: z.string().nullable(),
  is_active: z.boolean(),
  roles: z.array(workspaceRoleSchema),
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
      .route({ method: 'GET', path: '/workspaces/{workspace}/members' })
      .input(workspaceParam)
      .output(z.array(memberSchema)),
    candidates: oc
      .route({ method: 'GET', path: '/workspaces/{workspace}/member-candidates' })
      .input(workspaceParam.extend({ query: z.string().max(100).default('') }))
      .output(z.array(candidateSchema)),
    /** Adds the user to the workspace, or replaces their roles there. */
    set: oc
      .route({ method: 'PUT', path: '/workspaces/{workspace}/members/{user_id}' })
      .input(userParam.extend({ roles: z.array(workspaceRoleSchema).min(1) }))
      .output(memberSchema),
    remove: oc
      .route({ method: 'DELETE', path: '/workspaces/{workspace}/members/{user_id}' })
      .input(userParam)
      .output(z.object({ ok: z.boolean() }))
  }
};

export type WorkspaceMember = z.infer<typeof memberSchema>;
export type MemberCandidate = z.infer<typeof candidateSchema>;
