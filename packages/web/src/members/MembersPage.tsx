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
import { attributeGroupsQuery, errorMessage, WORKSPACE } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { api } from '../lib/apiClient';
import { PageHeader } from '../routes/PageHeader';
import { MemberDialog } from './MemberDialog';
import { roleWithLimit } from './limitText';
import { rolesQuery } from './roleQueries';
import { membersQuery } from './memberQueries';
import styles from './MembersPage.module.css';

type Dialogs = { member: WorkspaceMember | null } | null;

export const MembersPage = () => {
  const queryClient = useQueryClient();
  const canManage = useCan('members.manage');
  const members = useQuery({ ...membersQuery, enabled: canManage });
  const roleLabels = new Map(
    (useQuery({ ...rolesQuery, enabled: canManage }).data ?? []).map(role => [role.id, role.label])
  );
  const groupCodes = new Map(
    (useQuery({ ...attributeGroupsQuery, enabled: canManage }).data ?? []).map(group => [
      group.id,
      group.code
    ])
  );
  const [dialog, setDialog] = useState<Dialogs>(null);
  const [removing, setRemoving] = useState<WorkspaceMember | null>(null);

  const remove = useMutation({
    mutationFn: (userId: string) => api.members.remove({ workspace: WORKSPACE, user_id: userId }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['members'] });
      await queryClient.invalidateQueries({ queryKey: ['roles'] });
      await queryClient.invalidateQueries({ queryKey: ['workspaces'] });
    }
  });

  if (!canManage) {
    return (
      <div className={styles.page}>
        <PageHeader eyebrow="Settings" title="Members" />
        <p className={styles.muted}>Only workspace administrators can manage who has access.</p>
      </div>
    );
  }

  const failure = members.error ?? remove.error;

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow="Settings"
        title="Members"
        subtitle={members.data ? `${members.data.length} users have access` : undefined}
      >
        <Button onClick={() => setDialog({ member: null })}>Add user</Button>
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
              <TableHead>User</TableHead>
              <TableHead>Roles</TableHead>
              <TableHead>Status</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {members.data.map(member => (
              <TableRow key={member.user_id}>
                <TableCell>
                  {member.display_name} <span className={styles.muted}>{member.username}</span>
                </TableCell>
                <TableCell>
                  {[
                    ...member.roles.map(role => roleLabels.get(role) ?? role),
                    ...member.scoped_roles.map(grant =>
                      roleWithLimit(
                        roleLabels.get(grant.role) ?? grant.role,
                        grant,
                        id => groupCodes.get(id) ?? id
                      )
                    )
                  ].join(', ')}
                </TableCell>
                <TableCell>{member.is_active ? 'Active' : 'Deactivated'}</TableCell>
                <TableCell>
                  <span className={styles.actions}>
                    <Button
                      variant="ghost"
                      tone="neutral"
                      size="sm"
                      onClick={() => setDialog({ member })}
                    >
                      Edit roles
                    </Button>
                    <Button
                      variant="ghost"
                      tone="danger"
                      size="sm"
                      onClick={() => {
                        remove.reset();
                        setRemoving(member);
                      }}
                    >
                      Remove
                    </Button>
                  </span>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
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
