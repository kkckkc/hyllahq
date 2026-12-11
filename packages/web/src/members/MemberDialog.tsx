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
import { attributeGroupsQuery, errorMessage } from '../attributes/attributeQueries';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { localesQuery } from '../locales/localeQueries';
import { api } from '../lib/apiClient';
import { candidatesQuery } from './memberQueries';
import { rolesQuery } from './roleQueries';
import styles from './MembersPage.module.css';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

type Limit = {
  catalogs: string[];
  locales: string[];
  attribute_groups: string[];
};
const noLimit: Limit = { catalogs: [], locales: [], attribute_groups: [] };
const isLimited = (limit: Limit) =>
  limit.catalogs.length > 0 || limit.locales.length > 0 || limit.attribute_groups.length > 0;

/** A menu to limit a role to some of the options; none chosen means all of them. */
const LimitMenu = ({
  all,
  one,
  many,
  options,
  chosen,
  onChange
}: {
  all: string;
  one: string;
  many: string;
  options: { code: string; label: string }[];
  chosen: string[];
  onChange: (chosen: string[]) => void;
}) => (
  <Menu>
    <MenuTrigger render={<Button variant="outline" tone="neutral" size="sm" />}>
      {chosen.length === 0 ? all : `Only ${chosen.length} ${chosen.length === 1 ? one : many}`}
      <ChevronDownIcon />
    </MenuTrigger>
    <MenuContent align="start">
      {options.map(option => (
        <MenuCheckboxItem
          key={option.code}
          checked={chosen.includes(option.code)}
          onCheckedChange={on =>
            onChange(on ? [...chosen, option.code] : chosen.filter(code => code !== option.code))
          }
        >
          {option.label}
        </MenuCheckboxItem>
      ))}
    </MenuContent>
  </Menu>
);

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
  const roleList = useQuery(rolesQuery(workspace)).data ?? [];
  const catalogList = useQuery(catalogsQuery(workspace)).data ?? [];
  const localeList = useQuery(localesQuery(workspace)).data ?? [];
  const groupList = useQuery(attributeGroupsQuery(workspace)).data ?? [];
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
      if (!userId) throw new Error('Choose a user');
      return api.members.set({
        workspace,
        user_id: userId,
        roles: heldRoles.filter(role => !isLimited(held[role]!)),
        scoped_roles: heldRoles
          .filter(role => isLimited(held[role]!))
          .map(role => ({ role, ...held[role]! }))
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
    setHeld(({ [role]: _, ...rest }) => (on ? { ...rest, [role]: noLimit } : rest));

  const setLimit = (role: string, limit: Partial<Limit>) =>
    setHeld(current => ({
      ...current,
      [role]: { ...current[role]!, ...limit }
    }));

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
                    <div className={styles.limits}>
                      <LimitMenu
                        all="All catalogs"
                        one="catalog"
                        many="catalogs"
                        options={catalogList.map(({ code, label }) => ({
                          code,
                          label
                        }))}
                        chosen={held[role.id]!.catalogs}
                        onChange={catalogs => setLimit(role.id, { catalogs })}
                      />
                      <LimitMenu
                        all="All locales"
                        one="locale"
                        many="locales"
                        options={localeList.map(({ code, label }) => ({
                          code,
                          label
                        }))}
                        chosen={held[role.id]!.locales}
                        onChange={locales => setLimit(role.id, { locales })}
                      />
                      <LimitMenu
                        all="All attributes"
                        one="attribute group"
                        many="attribute groups"
                        options={groupList.map(({ id, label }) => ({
                          code: id,
                          label
                        }))}
                        chosen={held[role.id]!.attribute_groups}
                        onChange={attribute_groups => setLimit(role.id, { attribute_groups })}
                      />
                    </div>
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
