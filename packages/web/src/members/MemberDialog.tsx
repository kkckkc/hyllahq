import type { MemberCandidate, WorkspaceMember } from '@hyllahq/api-types/membersContract';
import { scopeProblem } from '@hyllahq/api-types/permissions';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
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
import { ChevronDownIcon } from '@hyllahq/components/icons';
import { Menu, MenuCheckboxItem, MenuContent, MenuTrigger } from '@hyllahq/components/Menu';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useDeferredValue, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage, WORKSPACE } from '../attributes/attributeQueries';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { api } from '../lib/apiClient';
import { candidatesQuery } from './memberQueries';
import { rolesQuery } from './roleQueries';
import styles from './MembersPage.module.css';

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
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const query = useDeferredValue(search.trim());
  const candidates = useQuery({ ...candidatesQuery(query), enabled: member === null });
  const [picked, setPicked] = useState<MemberCandidate | null>(null);
  const roleList = useQuery(rolesQuery).data ?? [];
  const catalogList = useQuery(catalogsQuery).data ?? [];
  // The roles the user holds, each with the catalogs it is limited to; none for the whole workspace
  const [held, setHeld] = useState<Record<string, string[]>>(
    member
      ? {
          ...Object.fromEntries(member.roles.map(role => [role, []])),
          ...Object.fromEntries(member.catalog_roles.map(grant => [grant.role, grant.catalogs]))
        }
      : { viewer: [] }
  );
  const heldRoles = Object.keys(held);

  const [error, setError] = useState<unknown>(null);
  const userId = member?.user_id ?? picked?.id;

  const save = useMutation({
    mutationFn: () => {
      if (!userId) throw new Error('Choose a user');
      return api.members.set({
        workspace: WORKSPACE,
        user_id: userId,
        roles: heldRoles.filter(role => held[role]!.length === 0),
        catalog_roles: heldRoles
          .filter(role => held[role]!.length > 0)
          .map(role => ({ role, catalogs: held[role]! }))
      });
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

  const toggle = (role: string, on: boolean) =>
    setHeld(({ [role]: _, ...rest }) => (on ? { ...rest, [role]: [] } : rest));

  const setCatalogs = (role: string, catalogs: string[]) =>
    setHeld(current => ({ ...current, [role]: catalogs }));

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate();
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{member ? label(member) : 'Add user'}</DialogTitle>
          <DialogDescription>
            {member
              ? 'Roles add up: the user can do everything any of their roles allows.'
              : 'Find a user, then choose their roles in this workspace. Create users under Settings > Users.'}
          </DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            {!member && (
              <Field>
                <FieldLabel>Search by name, username or email</FieldLabel>
                <Input
                  autoFocus
                  autoComplete="off"
                  value={search}
                  onChange={event => setSearch(event.target.value)}
                />
                <div className={styles.results}>
                  {candidates.data?.length === 0 && (
                    <span className={`${styles.result} ${styles.muted}`}>
                      {query === '' ? 'Everyone is already here.' : 'No matching users.'}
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
            <div className={styles.roles}>
              {roleList.map(role => (
                <div key={role.id}>
                  <Checkbox checked={role.id in held} onCheckedChange={on => toggle(role.id, on)}>
                    {role.label}
                  </Checkbox>
                  <div className={styles.roleHint}>{role.description}</div>
                  {role.id in held && scopeProblem(role.capabilities) === null && (
                    <Menu>
                      <MenuTrigger render={<Button variant="outline" tone="neutral" size="sm" />}>
                        {held[role.id]!.length === 0
                          ? 'All catalogs'
                          : `Only ${held[role.id]!.length} ${held[role.id]!.length === 1 ? 'catalog' : 'catalogs'}`}
                        <ChevronDownIcon />
                      </MenuTrigger>
                      <MenuContent align="start">
                        {catalogList.map(catalog => (
                          <MenuCheckboxItem
                            key={catalog.code}
                            checked={held[role.id]!.includes(catalog.code)}
                            onCheckedChange={on =>
                              setCatalogs(
                                role.id,
                                on
                                  ? [...held[role.id]!, catalog.code]
                                  : held[role.id]!.filter(code => code !== catalog.code)
                              )
                            }
                          >
                            {catalog.label}
                          </MenuCheckboxItem>
                        ))}
                      </MenuContent>
                    </Menu>
                  )}
                </div>
              ))}
            </div>
            {error !== null && (
              <p className={dialogStyles.error} role="alert">
                {errorMessage(error)}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={save.isPending || !userId || heldRoles.length === 0}>
              {member ? 'Save' : 'Add'}
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
