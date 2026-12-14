import { roleDescription, roleLabel } from '../i18n/labels';
import { scopeProblem } from '@hyllahq/api-types/permissions';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { useQuery } from '@tanstack/react-query';
import type { Dispatch, SetStateAction } from 'react';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { LimitFields } from './LimitFields';
import { isLimited, type Limit, noLimit } from './limits';
import styles from './MembersPage.module.css';
import { rolesQuery } from './roleQueries';

/** The chosen roles, each with what it is limited to; empty lists for no limit. */
export type HeldRoles = Record<string, Limit>;

export const toGrantRequest = (held: HeldRoles) => {
  const roles = Object.keys(held);
  return {
    roles: roles.filter(role => !isLimited(held[role]!)),
    scoped_roles: roles
      .filter(role => isLimited(held[role]!))
      .map(role => ({ role, ...held[role]! }))
  };
};

export const RolePicker = ({
  held,
  onChange
}: {
  held: HeldRoles;
  onChange: Dispatch<SetStateAction<HeldRoles>>;
}) => {
  const workspace = useWorkspaceId();
  const roleList = useQuery(rolesQuery(workspace)).data ?? [];

  const toggle = (role: string, on: boolean) =>
    onChange(({ [role]: _, ...rest }) => (on ? { ...rest, [role]: noLimit } : rest));

  const setLimit = (role: string, limit: Partial<Limit>) =>
    onChange(current => ({
      ...current,
      [role]: { ...current[role]!, ...limit }
    }));

  return (
    <div className={styles.roles}>
      {roleList.map(role => (
        <div key={role.id}>
          <Checkbox checked={role.id in held} onCheckedChange={on => toggle(role.id, on)}>
            {roleLabel(role)}
          </Checkbox>
          <div className={styles.roleHint}>{roleDescription(role)}</div>
          {role.id in held && scopeProblem(role.capabilities) === null && (
            <LimitFields limit={held[role.id]!} onChange={limit => setLimit(role.id, limit)} />
          )}
        </div>
      ))}
    </div>
  );
};
