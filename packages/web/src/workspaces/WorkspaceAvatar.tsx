import { t } from '../i18n/i18n';
import type { WorkspaceColour, WorkspaceEnvironment } from '@hyllahq/api-types/workspacesContract';
import type { CSSProperties } from 'react';
import styles from './WorkspaceAvatar.module.css';

/** The hue of each colour an avatar can be given. */
export const COLOUR_HUES: Record<WorkspaceColour, number> = {
  red: 25,
  orange: 55,
  amber: 85,
  green: 145,
  teal: 190,
  blue: 250,
  purple: 300,
  pink: 350
};

/** A hue of its own for each workspace, so that they are told apart at a glance. */
const hueOf = (id: string) =>
  [...id].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) % 360, 7);

const ENVIRONMENT_HUES: Record<WorkspaceEnvironment, number> = {
  production: 25,
  staging: 85,
  demo: 250
};

export const environmentLabel = (environment: WorkspaceEnvironment) =>
  ({
    production: t('workspaces.environmentProduction'),
    staging: t('workspaces.environmentStaging'),
    demo: t('workspaces.environmentDemo')
  })[environment];

export const colourLabel = (colour: WorkspaceColour) =>
  ({
    red: t('workspaces.colourRed'),
    orange: t('workspaces.colourOrange'),
    amber: t('workspaces.colourAmber'),
    green: t('workspaces.colourGreen'),
    teal: t('workspaces.colourTeal'),
    blue: t('workspaces.colourBlue'),
    purple: t('workspaces.colourPurple'),
    pink: t('workspaces.colourPink')
  })[colour];

/** The first letter of the workspace's name on its colour. */
export const WorkspaceAvatar = ({
  id,
  name,
  colour,
  size = 'md'
}: {
  id: string;
  name: string;
  /** The colour chosen for the workspace; one is made from the id when it has none. */
  colour?: WorkspaceColour | null;
  size?: 'md' | 'lg';
}) => (
  <span
    className={styles.avatar}
    data-size={size}
    style={{ '--workspace-hue': colour ? COLOUR_HUES[colour] : hueOf(id) } as CSSProperties}
    aria-hidden="true"
  >
    {name.trim().charAt(0).toUpperCase()}
  </span>
);

/** Says what the workspace is for, when it has been marked. */
export const EnvironmentTag = ({
  environment
}: {
  environment: WorkspaceEnvironment | null | undefined;
}) =>
  environment ? (
    <span
      className={styles.tag}
      data-environment={environment}
      style={{ '--tag-hue': ENVIRONMENT_HUES[environment] } as CSSProperties}
    >
      {environmentLabel(environment)}
    </span>
  ) : null;

/** What the user is in the workspace, from the standard roles they hold. */
export const roleSummary = (roles: readonly string[], isAdmin: boolean) => {
  if (roles.includes('workspace_admin')) return t('workspaces.roleAdmin');
  if (roles.includes('editor')) return t('workspaces.roleEditor');
  if (roles.includes('viewer')) return t('workspaces.roleViewer');
  if (roles.length > 0) return t('workspaces.roleCustom');
  return isAdmin ? t('workspaces.rolePlatformAdmin') : '';
};
