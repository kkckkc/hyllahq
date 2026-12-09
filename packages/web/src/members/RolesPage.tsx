import { CAPABILITY_INFO } from '@hyllahq/api-types/permissions';
import type { Role } from '@hyllahq/api-types/rolesContract';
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
import { errorMessage, WORKSPACE } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { api } from '../lib/apiClient';
import { PageHeader } from '../routes/PageHeader';
import styles from './MembersPage.module.css';
import { RoleDialog } from './RoleDialog';
import { rolesQuery } from './roleQueries';

type Dialogs = { role: Role | null } | null;

/** The standard roles and the custom roles of the workspace, which workspace admins manage. */
export const RolesPage = () => {
  const queryClient = useQueryClient();
  const canManage = useCan('members.manage');
  const roles = useQuery({ ...rolesQuery, enabled: canManage });
  const [dialog, setDialog] = useState<Dialogs>(null);
  const [deleting, setDeleting] = useState<Role | null>(null);

  const remove = useMutation({
    mutationFn: (id: string) => api.roles.delete({ workspace: WORKSPACE, role: id }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['roles'] })
  });

  if (!canManage) {
    return (
      <div className={styles.page}>
        <PageHeader eyebrow="Settings" title="Roles" />
        <p className={styles.muted}>Only workspace administrators can manage roles.</p>
      </div>
    );
  }

  const failure = roles.error ?? remove.error;

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow="Settings"
        title="Roles"
        subtitle={roles.data ? `${roles.data.length} roles` : undefined}
      >
        <Button onClick={() => setDialog({ role: null })}>New role</Button>
      </PageHeader>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {roles.data && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Role</TableHead>
              <TableHead>Can</TableHead>
              <TableHead>Members</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {roles.data.map(role => (
              <TableRow key={role.id}>
                <TableCell>
                  {role.label}{' '}
                  <span className={styles.muted}>
                    {role.is_system ? 'Standard' : (role.description ?? '')}
                  </span>
                </TableCell>
                <TableCell>
                  {role.capabilities
                    .map(capability => CAPABILITY_INFO[capability].label)
                    .join(', ')}
                </TableCell>
                <TableCell>{role.member_count}</TableCell>
                <TableCell>
                  {!role.is_system && (
                    <span className={styles.actions}>
                      <Button
                        variant="ghost"
                        tone="neutral"
                        size="sm"
                        onClick={() => setDialog({ role })}
                      >
                        Edit
                      </Button>
                      <Button
                        variant="ghost"
                        tone="danger"
                        size="sm"
                        onClick={() => {
                          remove.reset();
                          setDeleting(role);
                        }}
                      >
                        Delete
                      </Button>
                    </span>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {dialog && (
        <RoleDialog
          key={dialog.role?.id ?? 'new'}
          role={dialog.role}
          onClose={() => setDialog(null)}
        />
      )}
      <AlertDialog open={deleting !== null} onOpenChange={open => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogTitle>Delete {deleting?.label}?</AlertDialogTitle>
          <AlertDialogDescription>
            A role that users still hold cannot be deleted. Take it from them first.
          </AlertDialogDescription>
          <AlertDialogActions>
            <AlertDialogClose render={<Button variant="ghost" tone="neutral" />}>
              Cancel
            </AlertDialogClose>
            <AlertDialogClose
              render={<Button tone="danger" />}
              onClick={() => deleting && remove.mutate(deleting.id)}
            >
              Delete
            </AlertDialogClose>
          </AlertDialogActions>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};
