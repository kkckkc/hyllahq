import { t } from '../i18n/i18n';
import type { ManagedUser } from '@hyllahq/api-types/usersContract';
import { Button } from '@hyllahq/components/Button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { currentUserQuery } from '../auth/session';
import { api } from '../lib/apiClient';
import { PageHeader } from '../routes/PageHeader';
import { PasswordDialog } from './PasswordDialog';
import { UserDialog } from './UserDialog';
import styles from './UsersPage.module.css';

const usersQuery = queryOptions({
  queryKey: ['users'],
  queryFn: () => api.users.list()
});

type Dialogs = { kind: 'edit'; user: ManagedUser | null } | { kind: 'password'; user: ManagedUser };

export const UsersPage = () => {
  const queryClient = useQueryClient();
  const { data: me } = useQuery(currentUserQuery);
  const canManage = me?.can_manage_users === true;
  const users = useQuery({ ...usersQuery, enabled: canManage });
  const [dialog, setDialog] = useState<Dialogs | null>(null);

  const setActive = useMutation({
    mutationFn: ({ id, is_active }: { id: string; is_active: boolean }) =>
      api.users.update({ id, is_active }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['users'] })
  });

  if (me && !canManage) {
    return (
      <div className={styles.page}>
        <PageHeader eyebrow={t('common.settings')} title={t('common.users')} />
        <p className={styles.muted}>{t('users.usersAreNotManagedHere')}</p>
      </div>
    );
  }

  const failure = users.error ?? setActive.error;

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('common.settings')}
        title={t('common.users')}
        subtitle={users.data ? t('users.users2', { count: users.data.length }) : undefined}
      >
        <Button onClick={() => setDialog({ kind: 'edit', user: null })}>
          {t('users.newUser')}
        </Button>
      </PageHeader>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {users.data && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('common.user')}</TableHead>
              <TableHead>{t('common.email')}</TableHead>
              <TableHead>{t('common.role')}</TableHead>
              <TableHead>{t('common.status')}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {users.data.map(user => {
              const isSelf = user.id === me?.id;
              return (
                <TableRow key={user.id}>
                  <TableCell>
                    {user.display_name} <span className={styles.muted}>{user.username}</span>
                  </TableCell>
                  <TableCell>
                    {user.email ?? <span className={styles.muted}>{t('common.none')}</span>}
                  </TableCell>
                  <TableCell>
                    {user.is_admin ? t('users.platformAdmin') : t('common.user')}
                  </TableCell>
                  <TableCell>
                    {user.is_active ? t('common.active2') : t('users.deactivated')}
                  </TableCell>
                  <TableCell>
                    <span className={styles.actions}>
                      <Button
                        variant="ghost"
                        tone="neutral"
                        size="sm"
                        onClick={() => setDialog({ kind: 'edit', user })}
                      >
                        {t('common.edit')}
                      </Button>
                      {user.auth_provider === 'local' && (
                        <Button
                          variant="ghost"
                          tone="neutral"
                          size="sm"
                          onClick={() => setDialog({ kind: 'password', user })}
                        >
                          {t('users.setPassword')}
                        </Button>
                      )}
                      {!isSelf && (
                        <Button
                          variant="ghost"
                          tone={user.is_active ? 'danger' : 'neutral'}
                          size="sm"
                          onClick={() => {
                            setActive.reset();
                            setActive.mutate({
                              id: user.id,
                              is_active: !user.is_active
                            });
                          }}
                        >
                          {user.is_active ? t('common.deactivate') : t('users.activate')}
                        </Button>
                      )}
                    </span>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      {dialog?.kind === 'edit' && (
        <UserDialog
          key={dialog.user?.id ?? 'new'}
          user={dialog.user}
          isSelf={dialog.user?.id === me?.id}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'password' && (
        <PasswordDialog
          userId={dialog.user.id}
          name={dialog.user.display_name}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
};
