import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { scopedRoleSchema } from './membersContract';

const workspaceParam = z.object({ workspace: z.string() });
const inviteParam = workspaceParam.extend({ invite_id: z.string() });

const inviteSchema = z.object({
  id: z.string(),
  email: z.string(),
  roles: z.array(z.string()).describe('Ids of the roles given for the whole workspace'),
  scoped_roles: z.array(scopedRoleSchema),
  status: z.enum(['pending', 'declined', 'expired']),
  invited_by: z.string().describe('Name of the person who sent the invite'),
  created_at: z.string(),
  expires_at: z.string(),
  sent_at: z.string().nullable().describe('Null while the email is waiting to be sent'),
  send_failed: z.boolean().describe('The email could not be sent; resend to try again')
});

/** Lower case, as addresses are compared that way. */
export const inviteEmailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));

/** Inviting people by email. They are members once they accept. */
export const invitesContract = {
  invites: {
    list: oc
      .meta(access({ capability: 'members.manage', session: true }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/invites' })
      .input(workspaceParam)
      .output(z.array(inviteSchema)),
    /** Refused when the address belongs to a member or already has a pending invite. */
    create: oc
      .meta(access({ capability: 'members.manage', session: true }))
      .route({ method: 'POST', path: '/workspaces/{workspace}/invites', successStatus: 201 })
      .input(
        workspaceParam.extend({
          email: inviteEmailSchema,
          roles: z.array(z.string()).default([]),
          scoped_roles: z.array(scopedRoleSchema).default([])
        })
      )
      .output(inviteSchema),
    /** Sends a new link, valid for another full period; the old link stops working. */
    resend: oc
      .meta(access({ capability: 'members.manage', session: true }))
      .route({ method: 'POST', path: '/workspaces/{workspace}/invites/{invite_id}/resend' })
      .input(inviteParam)
      .output(inviteSchema),
    revoke: oc
      .meta(access({ capability: 'members.manage', session: true }))
      .route({ method: 'DELETE', path: '/workspaces/{workspace}/invites/{invite_id}' })
      .input(inviteParam)
      .output(z.object({ ok: z.boolean() }))
  }
};

export type WorkspaceInvite = z.infer<typeof inviteSchema>;
