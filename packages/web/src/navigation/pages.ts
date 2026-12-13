import { type Access, authorize, authorizeSomewhere } from '@hyllahq/api-types/permissions';

export type NavContext = {
  /** What the user holds in the current workspace; undefined while it loads. */
  access: Access | undefined;
  user: { is_admin: boolean; can_manage_users: boolean } | undefined;
};

export type PageSection =
  | 'top'
  | 'products'
  | 'model'
  | 'distribution'
  | 'data'
  | 'system'
  | 'settings';

type Page = {
  id: string;
  label: string;
  section: PageSection;
  to: `/$workspace${string}`;
  /** Left out for a page that everyone in the workspace is shown. */
  visible?: (context: NavContext) => boolean;
  /** Other words the page is found by. */
  keywords?: string;
};

const canEditRecords = ({ access }: NavContext) =>
  access !== undefined && authorizeSomewhere(access, 'data.edit');
const canManageMembers = ({ access }: NavContext) =>
  access !== undefined && authorize(access, 'members.manage');

/**
 * Every fixed page of a workspace, in the order the menus list them. The sidebars and the command
 * palette both read this, so they offer a user the same pages.
 */
export const PAGES = [
  { id: 'home', label: 'Home', section: 'top', to: '/$workspace' },
  {
    id: 'inbox',
    label: 'Inbox',
    section: 'top',
    to: '/$workspace/inbox',
    keywords: 'notifications'
  },
  { id: 'categories', label: 'Categories', section: 'products', to: '/$workspace/category-trees' },
  { id: 'assets', label: 'Assets', section: 'products', to: '/$workspace/assets' },
  { id: 'changes', label: 'Changes', section: 'products', to: '/$workspace/changes' },
  { id: 'attributes', label: 'Attributes', section: 'model', to: '/$workspace/attributes' },
  { id: 'entity-types', label: 'Entity types', section: 'model', to: '/$workspace/entity-types' },
  {
    id: 'relation-types',
    label: 'Relation types',
    section: 'model',
    to: '/$workspace/relation-types'
  },
  { id: 'asset-roles', label: 'Asset roles', section: 'model', to: '/$workspace/asset-roles' },
  { id: 'catalogs', label: 'Catalogs', section: 'distribution', to: '/$workspace/catalogs' },
  { id: 'channels', label: 'Channels', section: 'distribution', to: '/$workspace/channels' },
  {
    id: 'completeness',
    label: 'Completeness',
    section: 'distribution',
    to: '/$workspace/completeness'
  },
  {
    id: 'quality',
    label: 'Quality',
    section: 'distribution',
    to: '/$workspace/quality',
    keywords: 'score spelling dictionary'
  },
  {
    id: 'import',
    label: 'Import',
    section: 'data',
    to: '/$workspace/import',
    visible: canEditRecords,
    keywords: 'upload csv excel'
  },
  {
    id: 'import-sources',
    label: 'Import sources',
    section: 'data',
    to: '/$workspace/import-sources'
  },
  { id: 'conflicts', label: 'Conflicts', section: 'data', to: '/$workspace/conflicts' },
  { id: 'jobs', label: 'Jobs', section: 'data', to: '/$workspace/jobs', keywords: 'export' },
  { id: 'settings', label: 'Settings', section: 'system', to: '/$workspace/settings' },
  {
    id: 'languages',
    label: 'Languages',
    section: 'settings',
    to: '/$workspace/settings/locales',
    keywords: 'locales'
  },
  {
    id: 'members',
    label: 'Members & roles',
    section: 'settings',
    to: '/$workspace/settings/members',
    visible: canManageMembers,
    keywords: 'access permissions'
  },
  {
    id: 'service-accounts',
    label: 'Service accounts',
    section: 'settings',
    to: '/$workspace/settings/service-accounts',
    visible: canManageMembers
  },
  {
    id: 'users',
    label: 'Users',
    section: 'settings',
    to: '/$workspace/settings/users',
    visible: ({ user }) => user?.can_manage_users === true
  },
  {
    id: 'api-tokens',
    label: 'API tokens',
    section: 'settings',
    to: '/$workspace/settings/api-tokens'
  },
  { id: 'webhooks', label: 'Webhooks', section: 'settings', to: '/$workspace/settings/webhooks' },
  {
    id: 'copy-model',
    label: 'Copy model',
    section: 'settings',
    to: '/$workspace/settings/model',
    visible: ({ access }) => access !== undefined && authorize(access, 'schema.edit'),
    keywords: 'export import promote workspace configuration'
  },
  {
    id: 'audit-log',
    label: 'Audit log',
    section: 'settings',
    to: '/$workspace/settings/audit-log',
    visible: ({ access }) => access !== undefined && authorize(access, 'audit.view'),
    keywords: 'history'
  },
  {
    id: 'system-jobs',
    label: 'Jobs',
    section: 'settings',
    to: '/$workspace/settings/jobs',
    visible: ({ user }) => user?.is_admin === true,
    keywords: 'schedules'
  }
] as const satisfies readonly Page[];

export type NavPage = (typeof PAGES)[number];
export type PageId = NavPage['id'];

export const visiblePages = (context: NavContext) =>
  PAGES.filter(page => !('visible' in page) || page.visible(context));
