import { format, t } from '../i18n/i18n';
import type { WorkspaceInvite } from '@hyllahq/api-types/invitesContract';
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
import { errorMessage } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './MembersPage.module.css';

const invitesQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['invites', workspace],
    queryFn: () => api.invites.list({ workspace }),
    // Until the job server has sent what is waiting
    refetchInterval: query =>
      query.state.data?.some(
        invite => invite.status === 'pending' && !invite.sent_at && !invite.send_failed
      )
        ? 3000
        : false
  });

const statusText = (invite: WorkspaceInvite) => {
  if (invite.status === 'declined') return t('members.declined');
  if (invite.status === 'expired') return t('common.expired');
  if (invite.send_failed) return t('members.emailNotSent');
  if (!invite.sent_at) return t('members.waitingToBeSent');
  return t('assets.validUntilDate', { date: format().date(invite.expires_at) });
};

/** Invites that have not been accepted; nothing when there are none. */
export const InvitesSection = ({ roleName }: { roleName: (id: string) => string }) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const invites = useQuery(invitesQuery(workspace));
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['invites'] });

  const resend = useMutation({
    mutationFn: (invite_id: string) => api.invites.resend({ workspace, invite_id }),
    onSettled: refresh
  });
  const revoke = useMutation({
    mutationFn: (invite_id: string) => api.invites.revoke({ workspace, invite_id }),
    onSettled: refresh
  });

  const failure = invites.error ?? resend.error ?? revoke.error;
  if (!failure && !invites.data?.length) return null;

  return (
    <section className={styles.section} aria-label={t('members.invites')}>
      <h2 className={styles.sectionTitle}>{t('members.invites')}</h2>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('common.email')}</TableHead>
            <TableHead>{t('common.roles')}</TableHead>
            <TableHead>{t('members.invitedBy')}</TableHead>
            <TableHead>{t('common.status')}</TableHead>
            <TableHead />
          </TableRow>
        </TableHeader>
        <TableBody>
          {invites.data?.map(invite => (
            <TableRow key={invite.id}>
              <TableCell>{invite.email}</TableCell>
              <TableCell>
                {[...invite.roles, ...invite.scoped_roles.map(grant => grant.role)]
                  .map(roleName)
                  .join(', ')}
              </TableCell>
              <TableCell>{invite.invited_by}</TableCell>
              <TableCell>{statusText(invite)}</TableCell>
              <TableCell>
                <span className={styles.actions}>
                  {invite.status !== 'declined' && (
                    <Button
                      variant="ghost"
                      tone="neutral"
                      size="sm"
                      disabled={resend.isPending}
                      onClick={() => resend.mutate(invite.id)}
                    >
                      {t('members.resend')}
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    tone="danger"
                    size="sm"
                    disabled={revoke.isPending}
                    onClick={() => revoke.mutate(invite.id)}
                  >
                    {invite.status === 'declined' ? t('common.dismiss') : t('common.revoke')}
                  </Button>
                </span>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
};
