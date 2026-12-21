import { t } from '../i18n/i18n';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { currentUserQuery } from '../auth/session';
import { workspacesQuery } from '../auth/workspaceAccess';
import { DevUserSwitcher } from '../dev/DevUserSwitcher';
import { devConfigQuery } from '../dev/devQueries';
import { api } from '../lib/apiClient';
import { Brand } from '../routes/Brand';
import { EnvironmentTag, roleSummary, WorkspaceAvatar } from './WorkspaceAvatar';
import styles from './WorkspacesPage.module.css';

const ChevronIcon = () => (
  <svg
    aria-hidden="true"
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
  >
    <path d="m9 18 6-6-6-6" />
  </svg>
);

/** Lists the workspaces the user can open, for when it is not clear which one they want. */
export const WorkspacesPage = () => {
  const { data: user } = useQuery(currentUserQuery);
  const workspaces = useQuery(workspacesQuery);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [switchingUser, setSwitchingUser] = useState(false);
  const { data: devConfig } = useQuery(devConfigQuery);
  const canSwitchUser = user && devConfig?.userSwitcherEnabled;

  const signOut = async () => {
    await api.auth.logout();
    queryClient.clear();
    await navigate({ to: '/login' });
  };

  return (
    <main className={styles.screen}>
      <div className={styles.card}>
        <header className={styles.header}>
          <div className={styles.brand}>
            <Brand />
          </div>
          <h1 className={styles.title}>{t('workspaces.chooseAWorkspace')}</h1>
          {user && (
            <p className={styles.subtitle}>
              {t('workspaces.signedInAs', { user: user.display_name })}
            </p>
          )}
        </header>
        {workspaces.data?.length === 0 && (
          <p className={styles.empty}>{t('workspaces.youDontHaveAccessTo')}</p>
        )}
        {workspaces.error && (
          <p className={styles.error} role="alert">
            {t('workspaces.couldNotLoadYourWorkspaces')}
          </p>
        )}
        <ul className={styles.list}>
          {(workspaces.data ?? []).map(workspace => (
            <li key={workspace.id}>
              <Link
                to="/$workspace"
                params={{ workspace: workspace.id }}
                className={styles.workspace}
              >
                <WorkspaceAvatar
                  id={workspace.id}
                  name={workspace.name}
                  colour={workspace.avatar_colour}
                  size="lg"
                />
                <span className={styles.text}>
                  <span className={styles.name}>{workspace.name}</span>
                  <span className={styles.meta}>
                    {[workspace.id, roleSummary(workspace.roles, user?.is_admin ?? false)]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                <EnvironmentTag environment={workspace.environment} />
                <ChevronIcon />
              </Link>
            </li>
          ))}
        </ul>
      </div>
      <div className={styles.actions}>
        {canSwitchUser && (
          <button type="button" className={styles.action} onClick={() => setSwitchingUser(true)}>
            {t('common.switchUserDev')}
          </button>
        )}
        <button type="button" className={styles.action} onClick={signOut}>
          {t('common.signOut')}
        </button>
      </div>
      {canSwitchUser && switchingUser && (
        <DevUserSwitcher currentUserId={user.id} onClose={() => setSwitchingUser(false)} />
      )}
    </main>
  );
};
