import { t } from '../i18n/i18n';
import type { MemberCandidate, WorkspaceMember } from '@hyllahq/api-types/membersContract';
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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useDeferredValue, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { type Limit, noLimit } from './limits';
import { candidatesQuery } from './memberQueries';
import { RolePicker, toGrantRequest } from './RolePicker';
import styles from './MembersPage.module.css';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

const label = (user: Pick<MemberCandidate, 'display_name' | 'username'>) =>
  user.display_name === user.username ? user.username : `${user.display_name} (${user.username})`;

/**
 * Gives a user roles in the workspace. Without a `member` it searches the users that are not in
 * the workspace yet; with one it changes that member's roles.
 */
export const MemberDialog = ({
  member,
  onClose
}: {
  member: WorkspaceMember | null;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const query = useDeferredValue(search.trim());
  const candidates = useQuery({
    ...candidatesQuery(workspace, query),
    enabled: member === null
  });
  const [picked, setPicked] = useState<MemberCandidate | null>(null);
  // The roles the user holds, each with the catalogs, locales and attribute groups it is limited
  // to; empty lists for no limit
  const [held, setHeld] = useState<Record<string, Limit>>(
    member
      ? {
          ...Object.fromEntries(member.roles.map(role => [role, noLimit])),
          ...Object.fromEntries(
            member.scoped_roles.map(grant => [
              grant.role,
              {
                catalogs: grant.catalogs,
                locales: grant.locales,
                attribute_groups: grant.attribute_groups
              }
            ])
          )
        }
      : { viewer: noLimit }
  );
  const heldRoles = Object.keys(held);

  const [error, setError] = useState<unknown>(null);
  const userId = member?.user_id ?? picked?.id;

  const save = useMutation({
    mutationFn: () => {
      if (!userId) throw new Error(t('dev.chooseAUser'));
      return api.members.set({ workspace, user_id: userId, ...toGrantRequest(held) });
    },
    onSuccess: async () => {
      // The signed in user's own roles may have changed too
      await queryClient.invalidateQueries({ queryKey: ['members'] });
      await queryClient.invalidateQueries({ queryKey: ['roles'] });
      await queryClient.invalidateQueries({ queryKey: ['workspaces'] });
      onClose();
    },
    onError: setError
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate();
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{member ? label(member) : t('members.addUser')}</DialogTitle>
          <DialogDescription>
            {member ? t('members.rolesAddUpTheUser') : t('members.findAUserThenChoose')}
          </DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            {!member && (
              <Field>
                <FieldLabel>{t('members.searchByNameUsernameOr')}</FieldLabel>
                <Input
                  autoFocus
                  autoComplete="off"
                  value={search}
                  onChange={event => setSearch(event.target.value)}
                />
                <div className={styles.results}>
                  {candidates.data?.length === 0 && (
                    <span className={`${styles.result} ${styles.muted}`}>
                      {query === ''
                        ? t('members.everyoneIsAlreadyHere')
                        : t('members.noMatchingUsers')}
                    </span>
                  )}
                  {candidates.data?.map(candidate => (
                    <button
                      key={candidate.id}
                      type="button"
                      aria-pressed={picked?.id === candidate.id}
                      className={styles.result}
                      onClick={() => setPicked(candidate)}
                    >
                      <span className={picked?.id === candidate.id ? styles.selected : undefined}>
                        {label(candidate)}
                      </span>
                      {candidate.email && <span className={styles.muted}>{candidate.email}</span>}
                    </button>
                  ))}
                </div>
              </Field>
            )}
            <RolePicker held={held} onChange={setHeld} />
            {error !== null && (
              <p className={dialogStyles.error} role="alert">
                {errorMessage(error)}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
            <DialogConfirm
              type="submit"
              disabled={save.isPending || !userId || heldRoles.length === 0}
            >
              {member ? t('common.save') : t('common.add')}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
