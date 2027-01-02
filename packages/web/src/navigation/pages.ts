import { t } from '../i18n/i18n';
import { type Access, authorize, authorizeSomewhere } from '@hyllahq/api-types/permissions';

export type NavContext = {
  /** What the user holds in the current workspace; undefined while it loads. */
  access: Access | undefined;
  user: { is_admin: boolean; can_manage_users: boolean } | undefined;
};

/**
 * `inbox` holds the pages the Inbox opens, such as the full review of changes. They have no entry
 * in the sidebar but the command palette finds them. Nor has an `unlisted` page, which is opened from
 * what it is about.
 */
export type PageSection =
  'top' | 'inbox' | 'unlisted' | 'products' | 'manage' | 'system' | 'settings';

export type NavGroupId = 'model' | 'quality' | 'publishing';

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
    id: 'publishing',
    section: 'manage',
    get label() {
      return t('navigation.publishing');
    }
  }
] as const satisfies readonly { id: NavGroupId; section: PageSection; label: string }[];

export type NavGroup = (typeof NAV_GROUPS)[number];

export type SettingsGroupId =
  'workspace' | 'language' | 'access' | 'approvals' | 'integrations' | 'system';

/** The headings the settings menu lists its pages under. */
export const SETTINGS_GROUPS = [
  {
    id: 'workspace',
    get label() {
      return t('navigation.settingsWorkspace');
    }
  },
  {
    id: 'language',
    get label() {
      return t('navigation.settingsLanguage');
    }
  },
  {
    id: 'access',
    get label() {
      return t('navigation.settingsAccess');
    }
  },
  {
    id: 'approvals',
    get label() {
      return t('navigation.settingsApprovals');
    }
  },
  {
    id: 'integrations',
    get label() {
      return t('navigation.settingsIntegrations');
    }
  },
  {
    id: 'system',
    get label() {
      return t('navigation.settingsSystem');
    }
  }
] as const satisfies readonly { id: SettingsGroupId; label: string }[];

type Page = {
  id: string;
  label: string;
  section: PageSection;
  /** The sidebar entry the page shares with others; the page then has the section of the group. */
  group?: NavGroupId;
  /** The heading a page of the settings is listed under. */
  settingsGroup?: SettingsGroupId;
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
    id: 'import-export',
    get label() {
      return t('navigation.importExport');
    },
    section: 'manage',
    to: '/$workspace/import-export',
    get keywords() {
      return t('navigation.keywordsImportExport');
    }
  },
  {
    id: 'channels',
    get label() {
      return t('common.catalogsChannels');
    },
    section: 'manage',
    group: 'publishing',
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
    group: 'publishing',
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
    group: 'publishing',
    to: '/$workspace/releases',
    visible: ({ access }: NavContext) => access !== undefined && authorize(access, 'data.view'),
    get keywords() {
      return t('releases.keywords');
    }
  },
  {
    id: 'jobs',
    get label() {
      return t('jobs.backgroundJobs');
    },
    section: 'unlisted',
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
    settingsGroup: 'workspace',
    to: '/$workspace/settings/setup',
    visible: ({ access }: NavContext) =>
      access !== undefined &&
      authorize(access, 'schema.edit') &&
      authorize(access, 'members.manage')
  },
  {
    id: 'workspace-appearance',
    get label() {
      return t('workspaces.appearance');
    },
    section: 'settings',
    settingsGroup: 'workspace',
    to: '/$workspace/settings/appearance',
    visible: canManageMembers,
    get keywords() {
      return t('workspaces.appearanceKeywords');
    }
  },
  {
    id: 'ai',
    get label() {
      return t('ai.title');
    },
    section: 'settings',
    settingsGroup: 'workspace',
    to: '/$workspace/settings/ai',
    visible: canManageMembers
  },
  {
    id: 'copy-model',
    get label() {
      return t('common.copyModel');
    },
    section: 'settings',
    settingsGroup: 'workspace',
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
    settingsGroup: 'workspace',
    to: '/$workspace/settings/shared-workspaces',
    visible: ({ access }) =>
      access !== undefined && authorize(access, 'schema.edit') && authorize(access, 'data.view'),
    get keywords() {
      return t('navigation.keywordsSharedWorkspaces');
    }
  },
  {
    id: 'languages',
    get label() {
      return t('common.languages');
    },
    section: 'settings',
    settingsGroup: 'language',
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
    settingsGroup: 'language',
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
    settingsGroup: 'language',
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
    settingsGroup: 'access',
    to: '/$workspace/settings/members',
    visible: canManageMembers,
    get keywords() {
      return t('navigation.keywordsMembers');
    }
  },
  {
    id: 'suppliers',
    get label() {
      return t('suppliers.title');
    },
    section: 'settings',
    settingsGroup: 'access',
    to: '/$workspace/settings/suppliers',
    visible: canManageMembers
  },
  {
    id: 'audit-log',
    get label() {
      return t('common.auditLog');
    },
    section: 'settings',
    settingsGroup: 'access',
    to: '/$workspace/settings/audit-log',
    visible: ({ access }) => access !== undefined && authorize(access, 'audit.view'),
    get keywords() {
      return t('navigation.keywordsAuditLog');
    }
  },
  {
    id: 'change-policy',
    get label() {
      return t('settings.requireProposals');
    },
    section: 'settings',
    settingsGroup: 'approvals',
    to: '/$workspace/settings/change-policy',
    visible: canManageMembers,
    get keywords() {
      return t('navigation.keywordsChangePolicy');
    }
  },
  {
    id: 'release-policy',
    get label() {
      return t('settings.releasePolicy');
    },
    section: 'settings',
    settingsGroup: 'approvals',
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
    settingsGroup: 'integrations',
    to: '/$workspace/settings/service-accounts',
    visible: canManageMembers
  },
  {
    id: 'api-tokens',
    get label() {
      return t('common.apiTokens');
    },
    section: 'settings',
    settingsGroup: 'integrations',
    to: '/$workspace/settings/api-tokens'
  },
  {
    id: 'webhooks',
    get label() {
      return t('common.webhooks');
    },
    section: 'settings',
    settingsGroup: 'integrations',
    to: '/$workspace/settings/webhooks'
  },
  {
    id: 'external-connectors',
    get label() {
      return t('externalConnectors.title');
    },
    section: 'settings',
    settingsGroup: 'integrations',
    to: '/$workspace/settings/external-connectors',
    visible: canManageMembers,
    get keywords() {
      return t('navigation.keywordsConnectors');
    }
  },
  {
    id: 'users',
    get label() {
      return t('common.users');
    },
    section: 'settings',
    settingsGroup: 'system',
    to: '/$workspace/settings/users',
    visible: ({ user }) => user?.can_manage_users === true
  },
  {
    id: 'system-jobs',
    get label() {
      return t('jobs.systemJobs');
    },
    section: 'settings',
    settingsGroup: 'system',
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

/** The settings the user may see under their headings, leaving out a heading without any. */
export const settingsMenu = (context: NavContext) => {
  const pages = visiblePages(context).filter(page => page.section === 'settings');
  return SETTINGS_GROUPS.map(group => ({
    group,
    pages: pages.filter(page => page.settingsGroup === group.id)
  })).filter(entry => entry.pages.length > 0);
};
