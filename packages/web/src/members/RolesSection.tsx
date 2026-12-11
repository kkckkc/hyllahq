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
import { errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { api } from '../lib/apiClient';
import styles from './MembersPage.module.css';
import { RoleDialog } from './RoleDialog';
import { rolesQuery } from './roleQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

type Dialogs = { role: Role | null } | null;

/** The standard roles and the custom roles of the workspace, which workspace admins manage. */
export const RolesSection = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const canManage = useCan('members.manage');
  const roles = useQuery({ ...rolesQuery(workspace), enabled: canManage });
  const [dialog, setDialog] = useState<Dialogs>(null);
  const [deleting, setDeleting] = useState<Role | null>(null);

  const remove = useMutation({
    mutationFn: (id: string) => api.roles.delete({ workspace, role: id }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['roles'] })
  });

  const failure = roles.error ?? remove.error;

  return (
    <section className={styles.section}>
      <div className={styles.sectionHeader}>
        <div>
          <h2 className={styles.sectionTitle}>Roles</h2>
          <p className={styles.sectionHint}>
            {roles.data ? `${roles.data.length} roles. ` : ''}What each role can do. Give them to
            members above.
          </p>
        </div>
        <Button variant="outline" tone="neutral" onClick={() => setDialog({ role: null })}>
          New role
        </Button>
      </div>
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
                  <span className={styles.name}>
                    <span className={styles.nameText}>{role.label}</span>
                    <span className={styles.sub}>
                      {role.is_system ? 'Standard' : (role.description ?? '')}
                    </span>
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
                      <Menu>
                        <MenuTrigger
                          render={
                            <Button
                              variant="ghost"
                              tone="neutral"
                              size="sm"
                              aria-label={`Actions for ${role.label}`}
                            />
                          }
                        >
                          <MoreIcon />
                        </MenuTrigger>
                        <MenuContent align="end">
                          <MenuItem onClick={() => setDialog({ role })}>Edit</MenuItem>
                          <MenuItem
                            tone="danger"
                            icon={<TrashIcon />}
                            onClick={() => {
                              remove.reset();
                              setDeleting(role);
                            }}
                          >
                            Delete
                          </MenuItem>
                        </MenuContent>
                      </Menu>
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
    </section>
  );
};
