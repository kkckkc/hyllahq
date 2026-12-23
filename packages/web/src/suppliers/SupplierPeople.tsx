import { format, t } from '../i18n/i18n';
import { Button } from '@hyllahq/components/Button';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogForm,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { authConfigQuery } from '../auth/session';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { supplierUsersQuery } from './supplierQueries';
import styles from './Suppliers.module.css';

const InviteDialog = ({ supplierId, onClose }: { supplierId: string; onClose: () => void }) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const [email, setEmail] = useState('');
  const invite = useMutation({
    mutationFn: () => api.suppliers.invite({ workspace, supplier_id: supplierId, email }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['suppliers', workspace] });
      onClose();
    }
  });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    invite.mutate();
  };
  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('suppliers.invitePerson')}</DialogTitle>
          <DialogDescription>{t('suppliers.inviteHelp')}</DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            <Field>
              <FieldLabel>{t('common.email')}</FieldLabel>
              <Input
                autoFocus
                required
                type="email"
                autoComplete="off"
                value={email}
                onChange={event => setEmail(event.target.value)}
              />
            </Field>
            {invite.error && (
              <p className={dialogStyles.error} role="alert">
                {errorMessage(invite.error)}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
            <DialogConfirm type="submit" disabled={invite.isPending}>
              {t('members.sendInvite')}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};

/** The people who sign in for a supplier, and the invites that wait to be accepted. */
export const SupplierPeople = ({ supplierId }: { supplierId: string }) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const people = useQuery(supplierUsersQuery(workspace, supplierId));
  const emailEnabled = useQuery(authConfigQuery).data?.email_enabled === true;
  const [inviting, setInviting] = useState(false);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['suppliers', workspace] });

  const removeUser = useMutation({
    mutationFn: (user_id: string) =>
      api.suppliers.removeUser({ workspace, supplier_id: supplierId, user_id }),
    onSettled: refresh
  });
  const revoke = useMutation({
    mutationFn: (invite_id: string) =>
      api.suppliers.revokeInvite({ workspace, supplier_id: supplierId, invite_id }),
    onSettled: refresh
  });
  const failure = people.error ?? removeUser.error ?? revoke.error;
  const empty = people.data?.users.length === 0 && people.data.invites.length === 0;

  return (
    <section className={styles.section} aria-label={t('suppliers.people')}>
      <h2 className={styles.sectionTitle}>{t('suppliers.people')}</h2>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      <div>
        <Button
          variant="outline"
          tone="neutral"
          disabled={!emailEnabled}
          onClick={() => setInviting(true)}
        >
          {t('suppliers.invitePerson')}
        </Button>
      </div>
      {!emailEnabled && <p className={styles.muted}>{t('suppliers.emailNotSetUp')}</p>}
      {empty && <p className={styles.muted}>{t('suppliers.noPeople')}</p>}
      {people.data && !empty && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('common.name')}</TableHead>
              <TableHead>{t('common.email')}</TableHead>
              <TableHead>{t('common.status')}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {people.data.users.map(user => (
              <TableRow key={user.id}>
                <TableCell>{user.display_name}</TableCell>
                <TableCell>{user.email}</TableCell>
                <TableCell />
                <TableCell>
                  <span className={styles.actions}>
                    <Button
                      variant="ghost"
                      tone="danger"
                      size="sm"
                      disabled={removeUser.isPending}
                      onClick={() => removeUser.mutate(user.id)}
                    >
                      {t('common.remove')}
                    </Button>
                  </span>
                </TableCell>
              </TableRow>
            ))}
            {people.data.invites.map(invite => (
              <TableRow key={invite.id}>
                <TableCell />
                <TableCell>{invite.email}</TableCell>
                <TableCell>
                  {invite.status === 'declined'
                    ? t('members.declined')
                    : invite.status === 'expired'
                      ? t('common.expired')
                      : t('suppliers.inviteSent', { date: format().date(invite.expires_at) })}
                </TableCell>
                <TableCell>
                  <span className={styles.actions}>
                    <Button
                      variant="ghost"
                      tone="danger"
                      size="sm"
                      disabled={revoke.isPending}
                      onClick={() => revoke.mutate(invite.id)}
                    >
                      {t('common.revoke')}
                    </Button>
                  </span>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {inviting && <InviteDialog supplierId={supplierId} onClose={() => setInviting(false)} />}
    </section>
  );
};
