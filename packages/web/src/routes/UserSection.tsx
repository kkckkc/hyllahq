import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@hyllahq/components/Menu';
import { ThemeSubmenu } from '@hyllahq/components/theme/ThemeSubmenu';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { currentUserQuery } from '../auth/session';
import { useState } from 'react';
import { PasswordDialog } from '../users/PasswordDialog';
import { DevUserSwitcher } from '../dev/DevUserSwitcher';
import { devConfigQuery } from '../dev/devQueries';
import { api } from '../lib/apiClient';
import styles from './UserSection.module.css';

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(part => part[0])
    .join('')
    .toUpperCase();

export const UserSection = () => {
  const { data: user } = useQuery(currentUserQuery);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [changingPassword, setChangingPassword] = useState(false);
  const [switchingUser, setSwitchingUser] = useState(false);
  const { data: devConfig } = useQuery(devConfigQuery);

  const signOut = async () => {
    await api.auth.logout();
    queryClient.clear();
    await navigate({ to: '/login' });
  };

  if (!user) return null;

  return (
    <div className={styles.section}>
      <Menu>
        <MenuTrigger className={styles.user}>
          <span className={styles.avatar} aria-hidden="true">
            {initials(user.display_name)}
          </span>
          <span className={styles.name}>{user.display_name}</span>
          {user.is_admin && <span className={styles.role}>Admin</span>}
        </MenuTrigger>
        <MenuContent side="top">
          <ThemeSubmenu />
          {devConfig?.userSwitcherEnabled && (
            <MenuItem onClick={() => setSwitchingUser(true)}>Switch user (dev)</MenuItem>
          )}
          <MenuSeparator />
          {user.can_change_password && (
            <MenuItem onClick={() => setChangingPassword(true)}>Change password</MenuItem>
          )}
          <MenuItem onClick={signOut}>Sign out</MenuItem>
        </MenuContent>
      </Menu>
      {changingPassword && (
        <PasswordDialog name={user.display_name} onClose={() => setChangingPassword(false)} />
      )}
      {switchingUser && devConfig?.userSwitcherEnabled && (
        <DevUserSwitcher currentUserId={user.id} onClose={() => setSwitchingUser(false)} />
      )}
    </div>
  );
};
