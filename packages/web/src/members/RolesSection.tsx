import { roleLabel } from '../i18n/labels';
import { capabilityLabel } from '../i18n/labels';
import { format, t } from '../i18n/i18n';
import type { Role } from '@hyllahq/api-types/rolesContract';
import {
  AlertDialog,
  AlertDialogActions,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle
} from '@hyllahq/components/AlertDialog';
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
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
          <h2 className={styles.sectionTitle}>{t('common.roles')}</h2>
          <p className={styles.sectionHint}>
            {roles.data ? t('members.roles2', { total: roles.data.length }) : ''}
            {t('members.whatEachRoleCanDo')}
          </p>
        </div>
        <Button variant="outline" tone="neutral" onClick={() => setDialog({ role: null })}>
          {t('members.newRole')}
        </Button>
      </div>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {roles.data && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('common.role')}</TableHead>
              <TableHead>{t('members.can')}</TableHead>
              <TableHead>{t('common.members')}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {roles.data.map(role => (
              <TableRow key={role.id}>
                <TableCell>
                  <span className={styles.name}>
                    <span className={styles.nameText}>{roleLabel(role)}</span>
                    <span className={styles.sub}>
                      {role.is_system ? t('members.standard') : (role.description ?? '')}
                    </span>
                  </span>
                </TableCell>
                <TableCell>{role.capabilities.map(capabilityLabel).join(', ')}</TableCell>
                <TableCell>{format().number(role.member_count)}</TableCell>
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
                              aria-label={t('members.actionsFor2', { role: roleLabel(role) })}
                            />
                          }
                        >
                          <MoreIcon />
                        </MenuTrigger>
                        <MenuContent align="end">
                          <MenuItem onClick={() => setDialog({ role })}>
                            {t('common.edit')}
                          </MenuItem>
                          <MenuItem
                            tone="danger"
                            icon={<TrashIcon />}
                            onClick={() => {
                              remove.reset();
                              setDeleting(role);
                            }}
                          >
                            {t('common.delete')}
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
          <AlertDialogTitle>{t('common.delete2', { deleting: deleting?.label })}</AlertDialogTitle>
          <AlertDialogDescription>{t('members.aRoleThatUsersStill')}</AlertDialogDescription>
          <AlertDialogActions>
            <AlertDialogClose render={<DialogCancel />}>{t('common.cancel')}</AlertDialogClose>
            <AlertDialogClose
              render={<DialogConfirm destructive />}
              onClick={() => deleting && remove.mutate(deleting.id)}
            >
              {t('common.delete')}
            </AlertDialogClose>
          </AlertDialogActions>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
};
