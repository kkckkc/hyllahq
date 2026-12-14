import { t } from '../i18n/i18n';
import type { CSSProperties } from 'react';
import styles from './WorkspaceAvatar.module.css';

/** A hue of its own for each workspace, so that they are told apart at a glance. */
const hueOf = (id: string) =>
  [...id].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) % 360, 7);

/** The first letter of the workspace's name on its colour. */
export const WorkspaceAvatar = ({
  id,
  name,
  size = 'md'
}: {
  id: string;
  name: string;
  size?: 'md' | 'lg';
}) => (
  <span
    className={styles.avatar}
    data-size={size}
    style={{ '--workspace-hue': hueOf(id) } as CSSProperties}
    aria-hidden="true"
  >
    {name.trim().charAt(0).toUpperCase()}
  </span>
);

/** What the user is in the workspace, from the standard roles they hold. */
export const roleSummary = (roles: readonly string[], isAdmin: boolean) => {
  if (roles.includes('workspace_admin')) return t('workspaces.roleAdmin');
  if (roles.includes('editor')) return t('workspaces.roleEditor');
  if (roles.includes('viewer')) return t('workspaces.roleViewer');
  if (roles.length > 0) return t('workspaces.roleCustom');
  return isAdmin ? t('workspaces.rolePlatformAdmin') : '';
};
