import { t } from '../i18n/i18n';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@hyllahq/components/Menu';
import { ThemeSubmenu } from '@hyllahq/components/theme/ThemeSubmenu';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useParams } from '@tanstack/react-router';
import { currentUserQuery } from '../auth/session';
import { useSignOut } from '../auth/useSignOut';
import { useState } from 'react';
import { PasswordDialog } from '../users/PasswordDialog';
import { DevUserSwitcher } from '../dev/DevUserSwitcher';
import { devConfigQuery } from '../dev/devQueries';
import { useSidebarCollapsed } from './useSidebarCollapsed';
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
  const [changingPassword, setChangingPassword] = useState(false);
  const [switchingUser, setSwitchingUser] = useState(false);
  const { data: devConfig } = useQuery(devConfigQuery);
  const { collapsed } = useSidebarCollapsed();

  const signOut = useSignOut();
  const navigate = useNavigate();
  const { workspace } = useParams({ strict: false });

  if (!user) return null;

  return (
    <div className={styles.section}>
      <Menu>
        <MenuTrigger
          className={styles.user}
          data-collapsed={collapsed ? 'true' : undefined}
          aria-label={collapsed ? user.display_name : undefined}
          title={collapsed ? user.display_name : undefined}
        >
          <span className={styles.avatar} aria-hidden="true">
            {initials(user.display_name)}
          </span>
          <span className={styles.name}>{user.display_name}</span>
          {user.is_admin && <span className={styles.role}>{t('routes.admin')}</span>}
        </MenuTrigger>
        <MenuContent side="top">
          {workspace !== undefined && (
            <MenuItem
              onClick={() => navigate({ to: '/$workspace/account', params: { workspace } })}
            >
              {t('account.menuItem')}
            </MenuItem>
          )}
          <ThemeSubmenu />
          {devConfig?.userSwitcherEnabled && (
            <MenuItem onClick={() => setSwitchingUser(true)}>{t('common.switchUserDev')}</MenuItem>
          )}
          <MenuSeparator />
          {user.can_change_password && (
            <MenuItem onClick={() => setChangingPassword(true)}>
              {t('common.changePassword')}
            </MenuItem>
          )}
          <MenuItem onClick={signOut}>{t('common.signOut')}</MenuItem>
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
