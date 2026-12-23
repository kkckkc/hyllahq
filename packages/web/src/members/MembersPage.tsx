import { roleLabel } from '../i18n/labels';
import { t } from '../i18n/i18n';
import type { WorkspaceMember } from '@hyllahq/api-types/membersContract';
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
      roleLabel(role)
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
        <PageHeader eyebrow={t('common.settings')} title={t('common.membersRoles')} />
        <p className={styles.muted}>{t('members.onlyWorkspaceAdministratorsCanManage')}</p>
      </div>
    );
  }

  const failure = members.error ?? remove.error;

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('common.settings')}
        title={t('common.membersRoles')}
        subtitle={t('members.rolesCombineWhatSomeoneCan')}
      >
        {emailEnabled && (
          <Button variant="outline" tone="neutral" onClick={() => setInviting(true)}>
            {t('members.inviteByEmail')}
          </Button>
        )}
        <Button onClick={() => setDialog({ member: null })}>{t('members.addMember')}</Button>
      </PageHeader>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {members.data?.length === 0 && (
        <p className={styles.muted}>{t('members.nobodyHasARoleIn')}</p>
      )}
      {members.data && members.data.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('members.member')}</TableHead>
              <TableHead>{t('common.roles')}</TableHead>
              <TableHead>{t('common.scope2')}</TableHead>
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
                          ? t('members.serviceAccount')
                          : (member.email ?? member.username)}
                        {!member.is_active && t('common.deactivated')}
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
                    ? t('members.everything')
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
                            aria-label={t('members.actionsFor', { member: member.display_name })}
                          />
                        }
                      >
                        <MoreIcon />
                      </MenuTrigger>
                      <MenuContent align="end">
                        <MenuItem onClick={() => setDialog({ member })}>
                          {t('members.editRoles')}
                        </MenuItem>
                        <MenuItem
                          tone="danger"
                          icon={<TrashIcon />}
                          onClick={() => {
                            remove.reset();
                            setRemoving(member);
                          }}
                        >
                          {t('common.remove')}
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
          <AlertDialogTitle>
            {t('common.remove3', { removing: removing?.display_name })}
          </AlertDialogTitle>
          <AlertDialogDescription>{t('members.theyLoseAccessToThis')}</AlertDialogDescription>
          <AlertDialogActions>
            <AlertDialogClose render={<DialogCancel />}>{t('common.cancel')}</AlertDialogClose>
            <AlertDialogClose
              render={<DialogConfirm destructive />}
              onClick={() => removing && remove.mutate(removing.user_id)}
            >
              {t('common.remove')}
            </AlertDialogClose>
          </AlertDialogActions>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};
