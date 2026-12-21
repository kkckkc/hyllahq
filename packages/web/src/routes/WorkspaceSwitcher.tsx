import { t } from '../i18n/i18n';
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger
} from '@hyllahq/components/Menu';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { currentUserQuery } from '../auth/session';
import { useCan, useCurrentWorkspace, workspacesQuery } from '../auth/workspaceAccess';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { EnvironmentTag, roleSummary, WorkspaceAvatar } from '../workspaces/WorkspaceAvatar';
import { useSidebarCollapsed } from './useSidebarCollapsed';
import styles from './WorkspaceSwitcher.module.css';

const ChevronsIcon = () => (
  <svg
    aria-hidden="true"
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="m7 15 5 5 5-5" />
    <path d="m7 9 5-5 5 5" />
  </svg>
);

/** The current workspace at the top of the sidebar; opens a menu to go to another one. */
export const WorkspaceSwitcher = () => {
  const workspace = useWorkspaceId();
  const current = useCurrentWorkspace();
  const { data: workspaces = [] } = useQuery(workspacesQuery);
  const { data: user } = useQuery(currentUserQuery);
  const canManageMembers = useCan('members.manage');
  const navigate = useNavigate();
  const name = current?.name ?? workspace;
  const { collapsed } = useSidebarCollapsed();

  return (
    <Menu>
      <MenuTrigger
        className={styles.trigger}
        data-collapsed={collapsed ? 'true' : undefined}
        aria-label={t('routes.switchWorkspaceCurrent', { name })}
      >
        <WorkspaceAvatar id={workspace} name={name} colour={current?.avatar_colour} />
        <span className={styles.text}>
          <span className={styles.name}>{name}</span>
          <span className={styles.product}>{t('routes.hyllahq')}</span>
        </span>
        <span className={styles.tag}>
          <EnvironmentTag environment={current?.environment} />
        </span>
        <span className={styles.chevrons}>
          <ChevronsIcon />
        </span>
      </MenuTrigger>
      <MenuContent className={styles.menu}>
        <MenuGroup>
          <MenuGroupLabel>{t('routes.yourWorkspaces')}</MenuGroupLabel>
          <MenuRadioGroup
            value={workspace}
            onValueChange={(id: string) =>
              // Records differ between workspaces, so switching starts at the home page
              navigate({ to: '/$workspace', params: { workspace: id } })
            }
          >
            {workspaces.map(entry => (
              <MenuRadioItem key={entry.id} value={entry.id} closeOnClick>
                <span className={styles.entry}>
                  <WorkspaceAvatar id={entry.id} name={entry.name} colour={entry.avatar_colour} />
                  <span className={styles.text}>
                    <span className={styles.name}>{entry.name}</span>
                    <span className={styles.meta}>
                      {roleSummary(entry.roles, user?.is_admin ?? false)}
                    </span>
                  </span>
                  <EnvironmentTag environment={entry.environment} />
                </span>
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuGroup>
        <MenuSeparator />
        {canManageMembers && (
          <MenuItem
            onClick={() =>
              navigate({
                to: '/$workspace/settings/members',
                params: { workspace }
              })
            }
          >
            {t('routes.workspaceMembers')}
          </MenuItem>
        )}
        <MenuItem onClick={() => navigate({ to: '/workspaces' })}>
          {t('routes.allWorkspaces')}
        </MenuItem>
        {user?.is_admin && (
          <MenuItem onClick={() => navigate({ to: '/workspaces/new' })}>
            {t('common.createWorkspace')}
          </MenuItem>
        )}
      </MenuContent>
    </Menu>
  );
};
