import { t } from '../i18n/i18n';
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
  {
    id: 'home',
    get label() {
      return t('navigation.home');
    },
    section: 'top',
    to: '/$workspace'
  },
  {
    id: 'inbox',
    get label() {
      return t('common.inbox');
    },
    section: 'top',
    to: '/$workspace/inbox',
    get keywords() {
      return t('navigation.keywordsInbox');
    }
  },
  {
    id: 'categories',
    get label() {
      return t('common.categories');
    },
    section: 'products',
    to: '/$workspace/category-trees'
  },
  {
    id: 'assets',
    get label() {
      return t('common.assets');
    },
    section: 'products',
    to: '/$workspace/assets'
  },
  {
    id: 'changes',
    get label() {
      return t('common.changes');
    },
    section: 'products',
    to: '/$workspace/changes'
  },
  {
    id: 'attributes',
    get label() {
      return t('common.attributes');
    },
    section: 'model',
    to: '/$workspace/attributes'
  },
  {
    id: 'entity-types',
    get label() {
      return t('common.entityTypes');
    },
    section: 'model',
    to: '/$workspace/entity-types'
  },
  {
    id: 'relation-types',
    get label() {
      return t('common.relationTypes');
    },
    section: 'model',
    to: '/$workspace/relation-types'
  },
  {
    id: 'asset-roles',
    get label() {
      return t('common.assetRoles');
    },
    section: 'model',
    to: '/$workspace/asset-roles'
  },
  {
    id: 'catalogs',
    get label() {
      return t('common.catalogs');
    },
    section: 'distribution',
    to: '/$workspace/catalogs'
  },
  {
    id: 'channels',
    get label() {
      return t('common.channels');
    },
    section: 'distribution',
    to: '/$workspace/channels'
  },
  {
    id: 'completeness',
    get label() {
      return t('common.completeness');
    },
    section: 'distribution',
    to: '/$workspace/completeness'
  },
  {
    id: 'quality',
    get label() {
      return t('common.quality');
    },
    section: 'distribution',
    to: '/$workspace/quality',
    get keywords() {
      return t('navigation.keywordsQuality');
    }
  },
  {
    id: 'import',
    get label() {
      return t('common.import');
    },
    section: 'data',
    to: '/$workspace/import',
    visible: canEditRecords,
    get keywords() {
      return t('navigation.keywordsImport');
    }
  },
  {
    id: 'import-sources',
    get label() {
      return t('common.importSources');
    },
    section: 'data',
    to: '/$workspace/import-sources'
  },
  {
    id: 'conflicts',
    get label() {
      return t('common.conflicts');
    },
    section: 'data',
    to: '/$workspace/conflicts'
  },
  {
    id: 'jobs',
    get label() {
      return t('common.jobs');
    },
    section: 'data',
    to: '/$workspace/jobs',
    get keywords() {
      return t('navigation.keywordsJobs');
    }
  },
  {
    id: 'settings',
    get label() {
      return t('common.settings');
    },
    section: 'system',
    to: '/$workspace/settings'
  },
  {
    id: 'languages',
    get label() {
      return t('common.languages');
    },
    section: 'settings',
    to: '/$workspace/settings/locales',
    get keywords() {
      return t('navigation.keywordsLanguages');
    }
  },
  {
    id: 'members',
    get label() {
      return t('common.membersRoles');
    },
    section: 'settings',
    to: '/$workspace/settings/members',
    visible: canManageMembers,
    get keywords() {
      return t('navigation.keywordsMembers');
    }
  },
  {
    id: 'service-accounts',
    get label() {
      return t('common.serviceAccounts');
    },
    section: 'settings',
    to: '/$workspace/settings/service-accounts',
    visible: canManageMembers
  },
  {
    id: 'users',
    get label() {
      return t('common.users');
    },
    section: 'settings',
    to: '/$workspace/settings/users',
    visible: ({ user }) => user?.can_manage_users === true
  },
  {
    id: 'api-tokens',
    get label() {
      return t('common.apiTokens');
    },
    section: 'settings',
    to: '/$workspace/settings/api-tokens'
  },
  {
    id: 'webhooks',
    get label() {
      return t('common.webhooks');
    },
    section: 'settings',
    to: '/$workspace/settings/webhooks'
  },
  {
    id: 'copy-model',
    get label() {
      return t('common.copyModel');
    },
    section: 'settings',
    to: '/$workspace/settings/model',
    visible: ({ access }) => access !== undefined && authorize(access, 'schema.edit'),
    get keywords() {
      return t('navigation.keywordsCopyModel');
    }
  },
  {
    id: 'audit-log',
    get label() {
      return t('common.auditLog');
    },
    section: 'settings',
    to: '/$workspace/settings/audit-log',
    visible: ({ access }) => access !== undefined && authorize(access, 'audit.view'),
    get keywords() {
      return t('navigation.keywordsAuditLog');
    }
  },
  {
    id: 'system-jobs',
    get label() {
      return t('common.jobs');
    },
    section: 'settings',
    to: '/$workspace/settings/jobs',
    visible: ({ user }) => user?.is_admin === true,
    get keywords() {
      return t('navigation.keywordsSystemJobs');
    }
  }
] as const satisfies readonly Page[];

export type NavPage = (typeof PAGES)[number];
export type PageId = NavPage['id'];

export const visiblePages = (context: NavContext) =>
  PAGES.filter(page => !('visible' in page) || page.visible(context));
