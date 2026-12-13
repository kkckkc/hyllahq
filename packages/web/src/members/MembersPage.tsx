import type { WorkspaceMember } from '@hyllahq/api-types/membersContract';
import {
  AlertDialog,
  AlertDialogActions,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle
} from '@hyllahq/components/AlertDialog';
import { Button } from '@hyllahq/components/Button';
import { MoreIcon, TrashIcon } from '@hyllahq/components/icons';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@hyllahq/components/Menu';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { attributeGroupsQuery, errorMessage } from '../attributes/attributeQueries';
import { authConfigQuery } from '../auth/session';
import { useCan } from '../auth/workspaceAccess';
import { api } from '../lib/apiClient';
import { PageHeader } from '../routes/PageHeader';
import { InviteDialog } from './InviteDialog';
import { InvitesSection } from './InvitesSection';
import { MemberDialog } from './MemberDialog';
import { limitText } from './limitText';
import { rolesQuery } from './roleQueries';
import { RolesSection } from './RolesSection';
import { membersQuery } from './memberQueries';
import styles from './MembersPage.module.css';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(part => part !== '')
    .slice(0, 2)
    .map(part => part[0]?.toUpperCase())
    .join('');

/** A stable colour per person */
const hueOf = (id: string) =>
  [...id].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 360, 7);

type Dialogs = { member: WorkspaceMember | null } | null;

export const MembersPage = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const canManage = useCan('members.manage');
  const members = useQuery({ ...membersQuery(workspace), enabled: canManage });
  const roleLabels = new Map(
    (useQuery({ ...rolesQuery(workspace), enabled: canManage }).data ?? []).map(role => [
      role.id,
      role.label
    ])
  );
  const roleName = (id: string) => roleLabels.get(id) ?? id;
  const groupCodes = new Map(
    (useQuery({ ...attributeGroupsQuery(workspace), enabled: canManage }).data ?? []).map(group => [
      group.id,
      group.code
    ])
  );
  const [dialog, setDialog] = useState<Dialogs>(null);
  const [removing, setRemoving] = useState<WorkspaceMember | null>(null);
  const [inviting, setInviting] = useState(false);
  const emailEnabled = useQuery(authConfigQuery).data?.email_enabled === true;

  const remove = useMutation({
    mutationFn: (userId: string) => api.members.remove({ workspace, user_id: userId }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['members'] });
      await queryClient.invalidateQueries({ queryKey: ['roles'] });
      await queryClient.invalidateQueries({ queryKey: ['workspaces'] });
    }
  });

  if (!canManage) {
    return (
      <div className={styles.page}>
        <PageHeader eyebrow="Settings" title="Members & roles" />
        <p className={styles.muted}>Only workspace administrators can manage who has access.</p>
      </div>
    );
  }

  const failure = members.error ?? remove.error;

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow="Settings"
        title="Members & roles"
        subtitle="Roles combine what someone can do with where: attribute groups, languages and categories."
      >
        {emailEnabled && (
          <Button variant="outline" tone="neutral" onClick={() => setInviting(true)}>
            Invite by email
          </Button>
        )}
        <Button onClick={() => setDialog({ member: null })}>Add member</Button>
      </PageHeader>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {members.data?.length === 0 && (
        <p className={styles.muted}>
          Nobody has a role in this workspace yet. Add users, and give each one or more roles.
        </p>
      )}
      {members.data && members.data.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Member</TableHead>
              <TableHead>Roles</TableHead>
              <TableHead>Scope</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {members.data.map(member => (
              <TableRow
                key={member.user_id}
                className={styles.clickable}
                onClick={() => setDialog({ member })}
              >
                <TableCell>
                  <span className={styles.person}>
                    <span
                      className={styles.avatar}
                      style={{
                        background: `oklch(0.48 0.1 ${hueOf(member.user_id)})`
                      }}
                      aria-hidden="true"
                    >
                      {initialsOf(member.display_name)}
                    </span>
                    <span className={styles.name}>
                      <span className={styles.nameText}>{member.display_name}</span>
                      <span className={styles.sub}>
                        {member.kind === 'service'
                          ? 'Service account'
                          : (member.email ?? member.username)}
                        {!member.is_active && ' · Deactivated'}
                      </span>
                    </span>
                  </span>
                </TableCell>
                <TableCell>
                  {[
                    ...new Set([
                      ...member.roles.map(roleName),
                      ...member.scoped_roles.map(grant => roleName(grant.role))
                    ])
                  ].join(', ')}
                </TableCell>
                <TableCell>
                  {member.scoped_roles.length === 0
                    ? 'Everything'
                    : member.scoped_roles
                        .map(
                          grant =>
                            `${roleName(grant.role)} · ${limitText(grant, id => groupCodes.get(id) ?? id)}`
                        )
                        .join(', ')}
                </TableCell>
                <TableCell onClick={event => event.stopPropagation()}>
                  <span className={styles.actions}>
                    <Menu>
                      <MenuTrigger
                        render={
                          <Button
                            variant="ghost"
                            tone="neutral"
                            size="sm"
                            aria-label={`Actions for ${member.display_name}`}
                          />
                        }
                      >
                        <MoreIcon />
                      </MenuTrigger>
                      <MenuContent align="end">
                        <MenuItem onClick={() => setDialog({ member })}>Edit roles</MenuItem>
                        <MenuItem
                          tone="danger"
                          icon={<TrashIcon />}
                          onClick={() => {
                            remove.reset();
                            setRemoving(member);
                          }}
                        >
                          Remove
                        </MenuItem>
                      </MenuContent>
                    </Menu>
                  </span>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <InvitesSection roleName={roleName} />
      <RolesSection />
      {inviting && <InviteDialog onClose={() => setInviting(false)} />}
      {dialog && (
        <MemberDialog
          key={dialog.member?.user_id ?? 'new'}
          member={dialog.member}
          onClose={() => setDialog(null)}
        />
      )}
      <AlertDialog open={removing !== null} onOpenChange={open => !open && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogTitle>Remove {removing?.display_name}?</AlertDialogTitle>
          <AlertDialogDescription>
            They lose access to this workspace. Their account and their access to other workspaces
            stay as they are.
          </AlertDialogDescription>
          <AlertDialogActions>
            <AlertDialogClose render={<Button variant="ghost" tone="neutral" />}>
              Cancel
            </AlertDialogClose>
            <AlertDialogClose
              render={<Button tone="danger" />}
              onClick={() => removing && remove.mutate(removing.user_id)}
            >
              Remove
            </AlertDialogClose>
          </AlertDialogActions>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};
