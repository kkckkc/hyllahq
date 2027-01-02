import { t } from '../i18n/i18n';
import { type Access, authorize, authorizeSomewhere } from '@hyllahq/api-types/permissions';

export type NavContext = {
  /** What the user holds in the current workspace; undefined while it loads. */
  access: Access | undefined;
  user: { is_admin: boolean; can_manage_users: boolean } | undefined;
};

/**
 * `inbox` holds the pages the Inbox opens, such as the full review of changes. They have no entry
 * in the sidebar but the command palette finds them.
 */
export type PageSection = 'top' | 'inbox' | 'products' | 'manage' | 'system' | 'settings';

export type NavGroupId = 'model' | 'quality' | 'data';

/** Pages that share one sidebar entry, which folds out to list them. */
export const NAV_GROUPS = [
  {
    id: 'model',
    section: 'manage',
    get label() {
      return t('common.model');
    }
  },
  {
    id: 'quality',
    section: 'manage',
    get label() {
      return t('navigation.dataQuality');
    }
  },
  {
    id: 'data',
    section: 'manage',
    get label() {
      return t('common.dataInOut');
    }
  }
] as const satisfies readonly { id: NavGroupId; section: PageSection; label: string }[];

export type NavGroup = (typeof NAV_GROUPS)[number];

type Page = {
  id: string;
  label: string;
  section: PageSection;
  /** The sidebar entry the page shares with others; the page then has the section of the group. */
  group?: NavGroupId;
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
    id: 'changes',
    get label() {
      return t('common.changes');
    },
    section: 'inbox',
    to: '/$workspace/changes'
  },
  {
    id: 'conflicts',
    get label() {
      return t('common.conflicts');
    },
    section: 'inbox',
    to: '/$workspace/conflicts'
  },
  {
    id: 'tasks',
    get label() {
      return t('tasks.heading');
    },
    section: 'inbox',
    to: '/$workspace/tasks',
    visible: ({ access }: NavContext) =>
      access !== undefined && authorizeSomewhere(access, 'data.view')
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
    id: 'attributes',
    get label() {
      return t('common.attributes');
    },
    section: 'manage',
    group: 'model',
    to: '/$workspace/attributes'
  },
  {
    id: 'entity-types',
    get label() {
      return t('common.entityTypes');
    },
    section: 'manage',
    group: 'model',
    to: '/$workspace/entity-types'
  },
  {
    id: 'relation-types',
    get label() {
      return t('common.relationTypes');
    },
    section: 'manage',
    group: 'model',
    to: '/$workspace/relation-types'
  },
  {
    id: 'asset-roles',
    get label() {
      return t('common.assetRoles');
    },
    section: 'manage',
    group: 'model',
    to: '/$workspace/asset-roles'
  },
  {
    id: 'rules',
    get label() {
      return t('rules.title');
    },
    section: 'manage',
    group: 'model',
    to: '/$workspace/rules'
  },
  {
    id: 'suggest-model',
    get label() {
      return t('modelProposals.title');
    },
    section: 'manage',
    group: 'model',
    to: '/$workspace/suggest-model',
    visible: ({ access }: NavContext) => access !== undefined && authorize(access, 'schema.edit'),
    get keywords() {
      return t('navigation.keywordsSuggestModel');
    }
  },
  {
    id: 'data-quality',
    get label() {
      return t('quality.overview');
    },
    section: 'manage',
    group: 'quality',
    to: '/$workspace/data-quality',
    get keywords() {
      return t('navigation.keywordsQuality');
    }
  },
  {
    id: 'anomalies',
    get label() {
      return t('anomalies.title');
    },
    section: 'manage',
    group: 'quality',
    to: '/$workspace/anomalies',
    get keywords() {
      return t('anomalies.keywords');
    }
  },
  {
    id: 'translations',
    get label() {
      return t('translations.title');
    },
    section: 'manage',
    group: 'quality',
    to: '/$workspace/translations',
    visible: canEditRecords,
    get keywords() {
      return t('navigation.keywordsTranslations');
    }
  },
  {
    id: 'import',
    get label() {
      return t('common.import');
    },
    section: 'manage',
    group: 'data',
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
    section: 'manage',
    group: 'data',
    to: '/$workspace/import-sources'
  },
  {
    id: 'channels',
    get label() {
      return t('common.catalogsChannels');
    },
    section: 'manage',
    group: 'data',
    to: '/$workspace/channels',
    get keywords() {
      return t('navigation.keywordsChannels');
    }
  },
  {
    id: 'deliveries',
    get label() {
      return t('targets.title');
    },
    section: 'manage',
    group: 'data',
    to: '/$workspace/deliveries',
    visible: ({ access }: NavContext) => access !== undefined && authorize(access, 'data.view'),
    get keywords() {
      return t('targets.keywords');
    }
  },
  {
    id: 'releases',
    get label() {
      return t('channels.releases');
    },
    section: 'manage',
    group: 'data',
    to: '/$workspace/releases',
    visible: ({ access }: NavContext) => access !== undefined && authorize(access, 'data.view'),
    get keywords() {
      return t('releases.keywords');
    }
  },
  {
    id: 'jobs',
    get label() {
      return t('common.jobs');
    },
    section: 'manage',
    group: 'data',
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
    id: 'workspace-setup',
    get label() {
      return t('workspaces.setup');
    },
    section: 'settings',
    to: '/$workspace/settings/setup',
    visible: ({ access }: NavContext) =>
      access !== undefined &&
      authorize(access, 'schema.edit') &&
      authorize(access, 'members.manage')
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
    id: 'glossary',
    get label() {
      return t('glossary.title');
    },
    section: 'settings',
    to: '/$workspace/settings/glossary',
    visible: ({ access }) => access !== undefined && authorize(access, 'schema.edit'),
    get keywords() {
      return t('navigation.keywordsGlossary');
    }
  },
  {
    id: 'spelling',
    get label() {
      return t('quality.spelling');
    },
    section: 'settings',
    to: '/$workspace/settings/spelling',
    get keywords() {
      return t('navigation.keywordsSpelling');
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
    id: 'workspace-appearance',
    get label() {
      return t('workspaces.appearance');
    },
    section: 'settings',
    to: '/$workspace/settings/appearance',
    visible: canManageMembers,
    get keywords() {
      return t('workspaces.appearanceKeywords');
    }
  },
  {
    id: 'change-policy',
    get label() {
      return t('settings.requireProposals');
    },
    section: 'settings',
    to: '/$workspace/settings/change-policy',
    visible: canManageMembers
  },
  {
    id: 'release-policy',
    get label() {
      return t('settings.releasePolicy');
    },
    section: 'settings',
    to: '/$workspace/settings/release-policy',
    visible: canManageMembers,
    get keywords() {
      return t('settings.releasePolicyKeywords');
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
    id: 'external-connectors',
    get label() {
      return t('externalConnectors.title');
    },
    section: 'settings',
    to: '/$workspace/settings/external-connectors',
    visible: canManageMembers
  },
  {
    id: 'suppliers',
    get label() {
      return t('suppliers.title');
    },
    section: 'settings',
    to: '/$workspace/settings/suppliers',
    visible: canManageMembers
  },
  {
    id: 'ai',
    get label() {
      return t('ai.title');
    },
    section: 'settings',
    to: '/$workspace/settings/ai',
    visible: canManageMembers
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
    id: 'shared-workspaces',
    get label() {
      return t('workspacePublications.title');
    },
    section: 'settings',
    to: '/$workspace/settings/shared-workspaces',
    visible: ({ access }) =>
      access !== undefined && authorize(access, 'schema.edit') && authorize(access, 'data.view'),
    get keywords() {
      return t('navigation.keywordsSharedWorkspaces');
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
      return t('jobs.systemJobs');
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

export const groupOf = (page: NavPage): NavGroupId | undefined =>
  'group' in page ? page.group : undefined;

/** The pages of a group the user may see, in the order they are listed. */
export const groupPages = (context: NavContext, group: NavGroupId) =>
  visiblePages(context).filter(page => groupOf(page) === group);

export type NavEntry =
  | { kind: 'page'; page: NavPage }
  | { kind: 'group'; group: NavGroup; pages: NavPage[]; to: NavPage['to'] };

/**
 * What the sidebar lists in a section: a page of its own, or one entry for each group with a page
 * the user may see. A group's entry opens the first of them.
 */
export const navEntries = (context: NavContext, section: PageSection): NavEntry[] => {
  const entries: NavEntry[] = [];
  const listed = new Set<NavGroupId>();
  for (const page of visiblePages(context)) {
    if (page.section !== section) continue;
    const id = groupOf(page);
    if (id === undefined) {
      entries.push({ kind: 'page', page });
    } else if (!listed.has(id)) {
      listed.add(id);
      const group = NAV_GROUPS.find(candidate => candidate.id === id)!;
      const pages = groupPages(context, id);
      entries.push({ kind: 'group', group, pages, to: pages[0]!.to });
    }
  }
  return entries;
};
