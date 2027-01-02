import { api } from './lib/apiClient';
import { DeliveriesPage } from './targets/DeliveriesPage';
import { NewTargetDialog } from './targets/NewTargetDialog';
import { TargetPage } from './targets/TargetPage';
import { TasksPage } from './tasks/TasksPage';
import { TASK_STATUSES, TASK_VIEWS, type TaskSearch } from './tasks/taskQueries';
import { t } from './i18n/i18n';
import { createRootRoute, createRoute, createRouter, redirect } from '@tanstack/react-router';
import { AccountPage } from './account/AccountPage';
import { AssetLibraryPage } from './assets/AssetLibraryPage';
import { type AssetSearch, validateAssetSearch } from './assets/assetQueries';
import { type TranslationsSearch, TranslationsPage } from './translations/TranslationsPage';
import { AnomaliesPage } from './anomalies/AnomaliesPage';
import { DataQualityPage } from './quality/DataQualityPage';
import { type DataQualitySearch, dataQualitySearch } from './quality/dataQualitySearch';
import { SpellingPage } from './quality/SpellingPage';
import { CatalogDetailPage } from './catalogs/CatalogDetailPage';
import { ChannelPage } from './channels/ChannelPage';
import { type ChannelPageSearch, channelPageSearch } from './channels/channelPageSearch';
import { ChannelsPage } from './channels/ChannelsPage';
import { AttributeEditorPage } from './attributes/AttributeEditorPage';
import { AttributesLayout } from './attributes/AttributesLayout';
import { AttributesPage } from './attributes/AttributesPage';
import { TaxonomyUpdatePage } from './categories/TaxonomyUpdatePage';
import { CategoriesLayout } from './categories/CategoriesLayout';
import { CategoryPage } from './categories/CategoryPage';
import { CategoryTreePage } from './categories/CategoryTreePage';
import { LocalesPage } from './locales/LocalesPage';
import { GlossaryPage } from './glossary/GlossaryPage';
import { NewReleasePage } from './releases/NewReleasePage';
import { ReleasePage } from './releases/ReleasePage';
import { ReleasesPage } from './releases/ReleasesPage';
import { readReleasesSearch } from './releases/releasesSearch';
import type { CatalogDefaultStart } from './rules/ruleDraft';
import { RuleEditorPage } from './rules/RuleEditorPage';
import { RulesPage } from './rules/RulesPage';
import { MembersPage } from './members/MembersPage';
import { PortalRequestPage } from './supplierPortal/PortalRequestPage';
import { PortalRequestsPage } from './supplierPortal/PortalRequestsPage';
import { PortalShell } from './supplierPortal/PortalShell';
import { SupplierPage } from './suppliers/SupplierPage';
import { SharedWorkspacesPage } from './workspacePublications/SharedWorkspacesPage';
import { SuppliersPage } from './suppliers/SuppliersPage';
import { UsersPage } from './users/UsersPage';
import { AuditLogPage } from './audit/AuditLogPage';
import { JobsPage } from './jobs/JobsPage';
import { type JobsSearch, jobRunStatuses } from './jobs/jobQueries';
import { auditActions, auditKinds, type AuditSearch } from './audit/auditQueries';
import { type InboxSearch, NotificationsPage } from './notifications/NotificationsPage';
import { AssetRolesPage } from './assets/AssetRolesPage';
import { RelationTypeEditorPage } from './relations/RelationTypeEditorPage';
import { RelationTypesPage } from './relations/RelationTypesPage';
import { EntityTypePage, EntityTypesIndexPage } from './entities/EntityTypePage';
import { NewEntityTypePage } from './entities/NewEntityTypePage';
import { FamilyPage } from './entities/FamilyPage';
import { EntityTypesLayout } from './entities/EntityTypesLayout';
import { AcceptInvitePage } from './auth/AcceptInvitePage';
import { ForgotPasswordPage } from './auth/ForgotPasswordPage';
import { LoginScreen } from './auth/LoginScreen';
import { ResetPasswordPage } from './auth/ResetPasswordPage';
import { safeRedirect } from '@hyllahq/api-types/safeRedirect';
import { requireCan } from './auth/routeGuards';
import { currentUserQuery } from './auth/session';
import { queryClient } from './lib/queryClient';
import { AppShell } from './routes/AppShell';
import {
  setupStepSchema,
  type SetupStep,
  type Workspace
} from '@hyllahq/api-types/workspacesContract';
import { WorkspaceSetupPage } from './workspaces/WorkspaceSetupPage';
import { accessOf, workspacesQuery } from './auth/workspaceAccess';
import { lastWorkspace, pickWorkspace } from './workspaces/pickWorkspace';
import { NewWorkspacePage } from './workspaces/NewWorkspacePage';
import { WorkspacesPage } from './workspaces/WorkspacesPage';
import { HomePage } from './routes/HomePage';
import { ViewRedirect } from './catalog/views/ViewRedirect';
import { CatalogPage } from './catalog/CatalogPage';
import { validateCatalogSearch } from './catalog/catalogSearch';
import { parseIdList } from './catalog/facetFilters';
import { RecordGridPage, type GridSearch } from './catalog/grid/RecordGridPage';
import { EntityDetailPage } from './catalog/EntityDetailPage';
import { NewEntityPage } from './catalog/NewEntityPage';
import { AiSettingsPage } from './ai/AiSettingsPage';
import { ApiTokensPage } from './settings/ApiTokensPage';
import { ChangePolicyPage } from './settings/ChangePolicyPage';
import { ReleasePolicyPage } from './settings/ReleasePolicyPage';
import { WorkspaceAppearancePage } from './workspaces/WorkspaceAppearancePage';
import { ServiceAccountsPage } from './settings/ServiceAccountsPage';
import { ExternalConnectorsPage } from './settings/ExternalConnectorsPage';
import { WebhooksPage } from './settings/WebhooksPage';
import { SuggestModelPage } from './modelProposals/SuggestModelPage';
import { ModelTransferPage } from './modelTransfer/ModelTransferPage';
import { settingsMenu } from './navigation/pages';
import { SettingsLayout } from './settings/SettingsLayout';
import { ImportExportPage } from './transfers/ImportExportPage';
import {
  type ImportExportSearch,
  importExportSearch,
  transfersSearch
} from './transfers/transfersSearch';
import { ChangesPage } from './changes/ChangesPage';
import { CHANGE_VIEWS, type ChangesSearch } from './changes/changeRequestQueries';
import { ConflictsPage } from './conflicts/ConflictsPage';
import type { ConflictsSearch } from './conflicts/conflictQueries';
import { conflictStatuses } from '@hyllahq/api-types/conflictsContract';
import { TransfersPage } from './transfers/TransfersPage';
import type { TransfersSearch } from './transfers/transferQueries';

const rootRoute = createRootRoute();

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  validateSearch: (search: Record<string, unknown>): { redirect?: string; error?: string } => ({
    ...(typeof search['redirect'] === 'string' ? { redirect: search['redirect'] } : {}),
    ...(typeof search['error'] === 'string' ? { error: search['error'] } : {})
  }),
  beforeLoad: async ({ search }) => {
    if (await queryClient.ensureQueryData(currentUserQuery)) {
      throw redirect({ href: safeRedirect(search.redirect) });
    }
  },
  component: () => {
    const search = loginRoute.useSearch();
    return <LoginScreen redirectTo={safeRedirect(search.redirect)} error={search.error} />;
  }
});

// Reached from emailed links, signed in or not
const acceptInviteRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/accept-invite',
  component: AcceptInvitePage
});

const forgotPasswordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/forgot-password',
  component: ForgotPasswordPage
});

const resetPasswordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/reset-password',
  component: ResetPasswordPage
});

// Everything under this route requires a signed in user
const protectedRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'protected',
  beforeLoad: async ({ location }) => {
    if (!(await queryClient.ensureQueryData(currentUserQuery))) {
      throw redirect({ to: '/login', search: { redirect: location.href } });
    }
  }
});

/** Opens the workspace used last, else the first one; without any, the list explains why. */
const rootIndexRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: '/',
  beforeLoad: async () => {
    if ((await queryClient.ensureQueryData(currentUserQuery))?.supplier_only) {
      throw redirect({ to: '/supplier' });
    }
    const workspace = pickWorkspace(
      await queryClient.ensureQueryData(workspacesQuery),
      lastWorkspace.get()
    );
    throw workspace === undefined
      ? redirect({ to: '/workspaces' })
      : redirect({ to: '/$workspace', params: { workspace } });
  }
});

const workspacesRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: '/workspaces',
  beforeLoad: async () => {
    if ((await queryClient.ensureQueryData(currentUserQuery))?.supplier_only) {
      throw redirect({ to: '/supplier' });
    }
  },
  component: WorkspacesPage
});

// The supplier portal: for people of a supplier, who have no access to a workspace
const portalRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: '/supplier',
  component: PortalShell
});

const portalIndexRoute = createRoute({
  getParentRoute: () => portalRoute,
  path: '/',
  component: PortalRequestsPage
});

const portalRequestRoute = createRoute({
  getParentRoute: () => portalRoute,
  path: 'requests/$requestId',
  component: () => <PortalRequestPage requestId={portalRequestRoute.useParams().requestId} />
});

const newWorkspaceRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: '/workspaces/new',
  beforeLoad: async () => {
    const user = await queryClient.ensureQueryData(currentUserQuery);
    if (!user?.is_admin) throw redirect({ to: '/workspaces' });
  },
  component: NewWorkspacePage
});

// Every page of the app is in a workspace, whose id is the first segment of the URL
const workspaceRoute = createRoute({
  getParentRoute: () => protectedRoute,
  path: '/$workspace',
  beforeLoad: async ({ params }) => {
    if ((await queryClient.ensureQueryData(currentUserQuery))?.supplier_only) {
      throw redirect({ to: '/supplier' });
    }
    const known = (workspaces: Workspace[]) =>
      workspaces.some(workspace => workspace.id === params.workspace);
    // A workspace the user was added to, or created, since the list was loaded is not in it yet
    if (
      !known(await queryClient.ensureQueryData(workspacesQuery)) &&
      !known(await queryClient.fetchQuery({ ...workspacesQuery, staleTime: 0 }))
    ) {
      throw redirect({ to: '/workspaces' });
    }
    lastWorkspace.set(params.workspace);
  },
  component: AppShell
});

const homeRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: '/',
  component: HomePage
});

const catalogRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: 'catalog/$entityTypeId',
  validateSearch: validateCatalogSearch,
  component: () => {
    const navigate = catalogRoute.useNavigate();
    return (
      <CatalogPage
        entityTypeId={catalogRoute.useParams().entityTypeId}
        search={catalogRoute.useSearch()}
        onSearchChange={search => navigate({ search, replace: true })}
      />
    );
  }
});

const gridRoute = createRoute({
  beforeLoad: requireCan('data.edit'),
  getParentRoute: () => workspaceRoute,
  path: 'catalog/$entityTypeId/grid',
  validateSearch: (search: Record<string, unknown>): GridSearch => ({
    ...validateCatalogSearch(search),
    ...(parseIdList(search['records']).length > 0
      ? { records: parseIdList(search['records']) }
      : {})
  }),
  component: () => (
    <RecordGridPage
      entityTypeId={gridRoute.useParams().entityTypeId}
      search={gridRoute.useSearch()}
    />
  )
});

const newEntityRoute = createRoute({
  beforeLoad: requireCan('data.edit'),
  getParentRoute: () => workspaceRoute,
  path: 'catalog/$entityTypeId/new',
  validateSearch: (search: Record<string, unknown>): { family?: string } =>
    typeof search['family'] === 'string' ? { family: search['family'] } : {},
  component: () => (
    <NewEntityPage
      entityTypeId={newEntityRoute.useParams().entityTypeId}
      familyId={newEntityRoute.useSearch().family}
    />
  )
});

/** The tab of a record, and for the content tab the scope, locale and attribute to open at. */
type EntitySearch = {
  draft?: string;
  tab?:
    | 'variants'
    | 'inheritance'
    | 'classification'
    | 'assets'
    | 'readiness'
    | 'signals'
    | 'comments'
    | 'history';
  catalog?: string;
  channel?: string;
  locale?: string;
  attribute?: string;
  /** The comment threads shown beside the record: `all`, `record` or an attribute id */
  comments?: string;
  thread?: string;
  /** Set to put the cursor in the new comment on the comments tab */
  compose?: string;
  /** The version that the history tab shows read-only */
  version?: number;
};

const entityRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: 'catalog/$entityTypeId/$entityId',
  validateSearch: (search: Record<string, unknown>): EntitySearch => {
    const tab = search['tab'];
    const text = (
      key:
        | 'catalog'
        | 'channel'
        | 'locale'
        | 'attribute'
        | 'comments'
        | 'thread'
        | 'draft'
        | 'compose'
    ): EntitySearch => {
      const value = search[key];
      return typeof value === 'string' && value !== '' ? { [key]: value } : {};
    };
    const version = Number(search['version']);
    return {
      ...(tab === 'variants' ||
      tab === 'inheritance' ||
      tab === 'classification' ||
      tab === 'assets' ||
      tab === 'readiness' ||
      tab === 'signals' ||
      tab === 'comments' ||
      tab === 'history'
        ? { tab }
        : {}),
      ...text('catalog'),
      ...text('channel'),
      ...text('locale'),
      ...text('attribute'),
      ...text('comments'),
      ...text('thread'),
      ...text('compose'),
      ...text('draft'),
      ...(Number.isSafeInteger(version) && version > 0 ? { version } : {})
    };
  },
  component: () => {
    const { entityTypeId, entityId } = entityRoute.useParams();
    const { tab, comments, thread, compose, draft, version, ...focus } = entityRoute.useSearch();
    return (
      <EntityDetailPage
        key={entityId}
        entityTypeId={entityTypeId}
        entityId={entityId}
        // A link that names the comments to show, such as from the inbox, opens that tab
        tab={tab ?? (comments === undefined ? 'content' : 'comments')}
        focus={focus}
        comments={comments}
        thread={thread}
        compose={compose !== undefined}
        draftId={draft}
        version={version}
      />
    );
  }
});

const attributesRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: 'attributes',
  component: AttributesLayout
});

const allAttributesRoute = createRoute({
  getParentRoute: () => attributesRoute,
  path: '/',
  component: () => <AttributesPage />
});

const groupAttributesRoute = createRoute({
  getParentRoute: () => attributesRoute,
  path: '$groupId',
  component: () => <AttributesPage groupId={groupAttributesRoute.useParams().groupId} />
});

const newAttributeRoute = createRoute({
  beforeLoad: requireCan('schema.edit'),
  getParentRoute: () => attributesRoute,
  path: 'new',
  validateSearch: (search: Record<string, unknown>): { group?: string } =>
    typeof search['group'] === 'string' ? { group: search['group'] } : {},
  component: () => <AttributeEditorPage defaultGroupId={newAttributeRoute.useSearch().group} />
});

const editAttributeRoute = createRoute({
  beforeLoad: requireCan('schema.edit'),
  getParentRoute: () => attributesRoute,
  path: '$attributeId/edit',
  validateSearch: (search: Record<string, unknown>): { group?: string } =>
    typeof search['group'] === 'string' ? { group: search['group'] } : {},
  component: () => (
    <AttributeEditorPage
      attributeId={editAttributeRoute.useParams().attributeId}
      defaultGroupId={editAttributeRoute.useSearch().group}
    />
  )
});

const entityTypesRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: 'entity-types',
  component: EntityTypesLayout
});

const entityTypesIndexRoute = createRoute({
  getParentRoute: () => entityTypesRoute,
  path: '/',
  component: EntityTypesIndexPage
});

const newEntityTypeRoute = createRoute({
  getParentRoute: () => entityTypesRoute,
  path: 'new',
  component: NewEntityTypePage
});

const entityTypeRoute = createRoute({
  getParentRoute: () => entityTypesRoute,
  path: '$entityTypeId',
  validateSearch: (search: Record<string, unknown>): { tab?: 'quality' } =>
    search['tab'] === 'quality' ? { tab: 'quality' } : {},
  component: () => (
    <EntityTypePage
      entityTypeId={entityTypeRoute.useParams().entityTypeId}
      tab={entityTypeRoute.useSearch().tab}
    />
  )
});

const categoryTreesRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: 'category-trees',
  component: CategoriesLayout
});

const categoryTreesIndexRoute = createRoute({
  getParentRoute: () => categoryTreesRoute,
  path: '/',
  component: () => <CategoryTreePage />
});

const categoryTreeRoute = createRoute({
  getParentRoute: () => categoryTreesRoute,
  path: '$treeCode',
  component: () => <CategoryTreePage treeCode={categoryTreeRoute.useParams().treeCode} />
});

const taxonomyUpdateRoute = createRoute({
  getParentRoute: () => categoryTreesRoute,
  path: '$treeCode/updates/$updateId',
  component: () => {
    const { updateId } = taxonomyUpdateRoute.useParams();
    return <TaxonomyUpdatePage key={updateId} updateId={updateId} />;
  }
});

const categoryRoute = createRoute({
  getParentRoute: () => categoryTreesRoute,
  path: '$treeCode/$categoryId',
  component: () => {
    const { treeCode, categoryId } = categoryRoute.useParams();
    return <CategoryPage treeCode={treeCode} categoryId={categoryId} />;
  }
});

const suggestModelRoute = createRoute({
  beforeLoad: requireCan('schema.edit'),
  getParentRoute: () => workspaceRoute,
  path: 'suggest-model',
  component: SuggestModelPage
});

const relationTypesRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: 'relation-types',
  component: RelationTypesPage
});

const newRelationTypeRoute = createRoute({
  beforeLoad: requireCan('schema.edit'),
  getParentRoute: () => workspaceRoute,
  path: 'relation-types/new',
  component: () => <RelationTypeEditorPage />
});

const editRelationTypeRoute = createRoute({
  beforeLoad: requireCan('schema.edit'),
  getParentRoute: () => workspaceRoute,
  path: 'relation-types/$code/edit',
  component: () => <RelationTypeEditorPage code={editRelationTypeRoute.useParams().code} />
});

const rulesRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: 'rules',
  component: RulesPage
});

const newRuleRoute = createRoute({
  beforeLoad: requireCan('schema.edit'),
  getParentRoute: () => workspaceRoute,
  path: 'rules/new',
  validateSearch: (search: Record<string, unknown>): CatalogDefaultStart => ({
    ...(typeof search['catalog'] === 'string' ? { catalog: search['catalog'] } : {}),
    ...(typeof search['attribute'] === 'string' ? { attribute: search['attribute'] } : {}),
    ...(typeof search['type'] === 'string' ? { type: search['type'] } : {})
  }),
  component: () => <RuleEditorPage start={newRuleRoute.useSearch()} />
});

const editRuleRoute = createRoute({
  beforeLoad: requireCan('schema.edit'),
  getParentRoute: () => workspaceRoute,
  path: 'rules/$code/edit',
  component: () => <RuleEditorPage code={editRuleRoute.useParams().code} />
});

const deliveriesRoute = createRoute({
  beforeLoad: requireCan('data.view'),
  getParentRoute: () => workspaceRoute,
  path: 'deliveries',
  component: DeliveriesPage
});

// What keeps a target up to date used to have pages of its own
const toDeliveries = ({ params }: { params: { workspace: string } }) => {
  throw redirect({
    to: '/$workspace/deliveries',
    params: { workspace: params.workspace },
    replace: true
  });
};

const liveDeliveriesRoute = createRoute({
  beforeLoad: toDeliveries,
  getParentRoute: () => workspaceRoute,
  path: 'live-deliveries'
});

const liveDeliveryRoute = createRoute({
  beforeLoad: toDeliveries,
  getParentRoute: () => workspaceRoute,
  path: 'live-deliveries/$id'
});

const releasesRoute = createRoute({
  beforeLoad: requireCan('data.view'),
  getParentRoute: () => workspaceRoute,
  path: 'releases',
  validateSearch: readReleasesSearch,
  component: () => {
    const navigate = releasesRoute.useNavigate();
    return (
      <ReleasesPage
        search={releasesRoute.useSearch()}
        onSearchChange={search => navigate({ search: readReleasesSearch(search), replace: true })}
      />
    );
  }
});

const newReleaseRoute = createRoute({
  beforeLoad: requireCan('schema.edit'),
  getParentRoute: () => workspaceRoute,
  path: 'releases/new',
  component: NewReleasePage
});

const releaseRoute = createRoute({
  beforeLoad: requireCan('data.view'),
  getParentRoute: () => workspaceRoute,
  path: 'releases/$id',
  validateSearch: (search: Record<string, unknown>): { tab?: 'settings' } =>
    search['tab'] === 'settings' ? { tab: 'settings' } : {},
  component: () => {
    const { id } = releaseRoute.useParams();
    const navigate = releaseRoute.useNavigate();
    return (
      <ReleasePage
        key={id}
        id={id}
        tab={releaseRoute.useSearch().tab ?? 'overview'}
        onTabChange={tab => navigate({ search: tab === 'settings' ? { tab } : {}, replace: true })}
      />
    );
  }
});

const assetRolesRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: 'asset-roles',
  component: AssetRolesPage
});

const accountRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: 'account',
  component: AccountPage
});

const settingsRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: 'settings',
  component: SettingsLayout
});

const settingsIndexRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: '/',
  beforeLoad: async ({ params }) => {
    const [workspaces, user] = await Promise.all([
      queryClient.ensureQueryData(workspacesQuery),
      queryClient.ensureQueryData(currentUserQuery)
    ]);
    const access = accessOf(workspaces.find(({ id }) => id === params.workspace));
    const [first] = settingsMenu({ access, user: user ?? undefined });
    throw redirect({ to: first?.pages[0]?.to ?? '/$workspace/settings/locales', params });
  }
});

const workspaceSetupRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: '/setup',
  beforeLoad: async context => {
    await requireCan('members.manage')(context);
    await requireCan('schema.edit')(context);
  },
  validateSearch: (
    search: Record<string, unknown>
  ): { step?: 'identity' | 'summary' | SetupStep } => {
    const step = search['step'];
    return {
      step: step === 'identity' || step === 'summary' ? step : setupStepSchema.safeParse(step).data
    };
  },
  component: () => (
    <WorkspaceSetupPage
      key={workspaceSetupRoute.useParams().workspace}
      step={workspaceSetupRoute.useSearch().step}
    />
  )
});

const localesRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: '/locales',
  component: LocalesPage
});

const glossaryRoute = createRoute({
  beforeLoad: requireCan('schema.edit'),
  getParentRoute: () => settingsRoute,
  path: '/glossary',
  component: GlossaryPage
});

const spellingRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: '/spelling',
  component: SpellingPage
});

const membersRoute = createRoute({
  beforeLoad: requireCan('members.manage'),
  getParentRoute: () => settingsRoute,
  path: '/members',
  component: MembersPage
});

const suppliersRoute = createRoute({
  beforeLoad: requireCan('members.manage'),
  getParentRoute: () => settingsRoute,
  path: '/suppliers',
  component: SuppliersPage
});

const supplierRoute = createRoute({
  beforeLoad: requireCan('members.manage'),
  getParentRoute: () => settingsRoute,
  path: '/suppliers/$supplierId',
  component: () => <SupplierPage supplierId={supplierRoute.useParams().supplierId} />
});

const workspaceAppearanceRoute = createRoute({
  beforeLoad: requireCan('members.manage'),
  getParentRoute: () => settingsRoute,
  path: '/appearance',
  component: WorkspaceAppearancePage
});

const changePolicyRoute = createRoute({
  beforeLoad: requireCan('members.manage'),
  getParentRoute: () => settingsRoute,
  path: '/change-policy',
  component: ChangePolicyPage
});

const releasePolicyRoute = createRoute({
  beforeLoad: requireCan('members.manage'),
  getParentRoute: () => settingsRoute,
  path: '/release-policy',
  component: ReleasePolicyPage
});

const serviceAccountsRoute = createRoute({
  beforeLoad: requireCan('members.manage'),
  getParentRoute: () => settingsRoute,
  path: '/service-accounts',
  component: ServiceAccountsPage
});

const usersRoute = createRoute({
  beforeLoad: async ({ params }) => {
    const user = await queryClient.ensureQueryData(currentUserQuery);
    if (!user?.can_manage_users) throw redirect({ to: '/$workspace', params });
  },
  getParentRoute: () => settingsRoute,
  path: '/users',
  component: UsersPage
});

const apiTokensRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: '/api-tokens',
  component: ApiTokensPage
});

const aiSettingsRoute = createRoute({
  beforeLoad: requireCan('members.manage'),
  getParentRoute: () => settingsRoute,
  path: '/ai',
  component: AiSettingsPage
});

const webhooksRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: '/webhooks',
  component: WebhooksPage
});

const externalConnectorsRoute = createRoute({
  beforeLoad: requireCan('members.manage'),
  getParentRoute: () => settingsRoute,
  path: '/external-connectors',
  component: ExternalConnectorsPage
});

const modelTransferRoute = createRoute({
  beforeLoad: requireCan('schema.edit'),
  getParentRoute: () => settingsRoute,
  path: '/model',
  component: ModelTransferPage
});

const sharedWorkspacesRoute = createRoute({
  beforeLoad: requireCan('schema.edit'),
  getParentRoute: () => settingsRoute,
  path: '/shared-workspaces',
  component: SharedWorkspacesPage
});

const auditLogRoute = createRoute({
  beforeLoad: requireCan('audit.view'),
  getParentRoute: () => settingsRoute,
  path: '/audit-log',
  validateSearch: (search: Record<string, unknown>): AuditSearch => {
    const page = Number(search['page']);
    const text = (key: string) =>
      typeof search[key] === 'string' && search[key] !== '' ? (search[key] as string) : undefined;
    const date = (key: string) => {
      const value = text(key);
      return value !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined;
    };
    const kind = auditKinds.find(candidate => candidate === search['kind']);
    const action = auditActions.find(candidate => candidate === search['action']);
    return {
      ...(text('q') ? { q: text('q') } : {}),
      ...(kind ? { kind } : {}),
      ...(action ? { action } : {}),
      ...(text('actor') ? { actor: text('actor') } : {}),
      ...(date('from') ? { from: date('from') } : {}),
      ...(date('to') ? { to: date('to') } : {}),
      ...(Number.isInteger(page) && page > 1 ? { page } : {}),
      ...(text('export') ? { export: text('export') } : {})
    };
  },
  component: () => {
    const navigate = auditLogRoute.useNavigate();
    return (
      <AuditLogPage
        search={auditLogRoute.useSearch()}
        onSearchChange={search => navigate({ search, replace: true })}
      />
    );
  }
});

const jobsRoute = createRoute({
  beforeLoad: async ({ params }) => {
    const user = await queryClient.ensureQueryData(currentUserQuery);
    if (!user?.is_admin) throw redirect({ to: '/$workspace', params });
  },
  getParentRoute: () => settingsRoute,
  path: '/jobs',
  validateSearch: (search: Record<string, unknown>): JobsSearch => {
    const page = Number(search['page']);
    const status = jobRunStatuses.find(candidate => candidate === search['status']);
    return {
      ...(status ? { status } : {}),
      ...(typeof search['type'] === 'string' && search['type'] !== ''
        ? { type: search['type'] }
        : {}),
      ...(Number.isInteger(page) && page > 1 ? { page } : {})
    };
  },
  component: () => {
    const navigate = jobsRoute.useNavigate();
    return (
      <JobsPage
        search={jobsRoute.useSearch()}
        onSearchChange={search => navigate({ search, replace: true })}
      />
    );
  }
});

const assetsRoute = createRoute({
  beforeLoad: requireCan('data.view'),
  getParentRoute: () => workspaceRoute,
  path: 'assets',
  validateSearch: (search: Record<string, unknown>): AssetSearch => validateAssetSearch(search),
  component: () => {
    const navigate = assetsRoute.useNavigate();
    return (
      <AssetLibraryPage
        search={assetsRoute.useSearch()}
        onSearchChange={search => navigate({ search, replace: true })}
      />
    );
  }
});

const inboxRoute = createRoute({
  beforeLoad: requireCan('data.view'),
  getParentRoute: () => workspaceRoute,
  path: 'inbox',
  validateSearch: (search: Record<string, unknown>): InboxSearch => ({
    ...(typeof search['n'] === 'string' && search['n'] !== '' ? { n: search['n'] } : {}),
    ...(typeof search['a'] === 'string' && search['a'] !== '' ? { a: search['a'] } : {})
  }),
  component: () => {
    const { n, a } = inboxRoute.useSearch();
    return <NotificationsPage selectedId={n} selectedAction={a} />;
  }
});

const savedViewRoute = createRoute({
  beforeLoad: requireCan('data.view'),
  getParentRoute: () => workspaceRoute,
  path: 'views/$viewId',
  component: () => <ViewRedirect viewId={savedViewRoute.useParams().viewId} />
});

// Catalogs were a page of their own; old links still work
const catalogsRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: 'catalogs',
  beforeLoad: ({ params }) => {
    throw redirect({ to: '/$workspace/channels', params, replace: true });
  }
});

/** A release that a link opens. */
type ChannelSearch = { release?: string };

const channelSearch = (search: Record<string, unknown>): ChannelSearch => ({
  release: typeof search['release'] === 'string' ? search['release'] : undefined
});

const channelsRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: 'channels',
  validateSearch: (search: Record<string, unknown>): ChannelSearch & { channel?: string } => ({
    ...channelSearch(search),
    channel: typeof search['channel'] === 'string' ? search['channel'] : undefined
  }),
  // Links used to name the channel in the search
  beforeLoad: ({ params, search: { channel, ...search } }) => {
    if (channel !== undefined) {
      throw redirect({
        to: '/$workspace/channels/$channel',
        params: { ...params, channel },
        search,
        replace: true
      });
    }
  },
  component: ChannelsPage
});

const channelRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: 'channels/$channel',
  validateSearch: (search: Record<string, unknown>): ChannelSearch & ChannelPageSearch => ({
    ...channelSearch(search),
    ...channelPageSearch(search)
  }),
  // Notifications and the history of records name a release by what it froze for the channel
  beforeLoad: async ({ params, search: { release, ...search } }) => {
    if (release === undefined) return;
    const { workspace, channel } = params;
    const part = await api.releases.get({ workspace, channel, id: release }).catch(() => null);
    throw part === null
      ? redirect({
          to: '/$workspace/channels/$channel',
          params,
          // Where the releases of the channel are
          search: { ...search, tab: 'targets' },
          replace: true
        })
      : redirect({
          to: '/$workspace/releases/$id',
          params: { workspace, id: part.release.id },
          replace: true
        });
  },
  component: () => {
    const navigate = channelRoute.useNavigate();
    const { release: _, ...search } = channelRoute.useSearch();
    return (
      <ChannelPage
        code={channelRoute.useParams().channel}
        search={search}
        onSearchChange={next => navigate({ search: next, replace: true, resetScroll: false })}
      />
    );
  }
});

const TARGETS_TAB: ChannelPageSearch = { tab: 'targets' };

const newTargetRoute = createRoute({
  beforeLoad: requireCan('schema.edit'),
  getParentRoute: () => workspaceRoute,
  path: 'channels/$channel/targets/new',
  validateSearch: (search: Record<string, unknown>): { copy?: string } =>
    typeof search['copy'] === 'string' && search['copy'] !== '' ? { copy: search['copy'] } : {},
  component: () => {
    const { channel } = newTargetRoute.useParams();
    const { copy } = newTargetRoute.useSearch();
    const navigate = newTargetRoute.useNavigate();
    // Over the tab it is opened from, which the browser's way back leads to as well
    const show = (search: ChannelPageSearch) =>
      void navigate({ to: '/$workspace/channels/$channel', params: { channel }, search });
    return (
      <>
        <ChannelPage code={channel} search={TARGETS_TAB} onSearchChange={show} />
        <NewTargetDialog
          key={`${channel} ${copy}`}
          channel={channel}
          copy={copy}
          onClose={() => show(TARGETS_TAB)}
        />
      </>
    );
  }
});

const targetRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: 'channels/$channel/targets/$id',
  component: () => {
    const { channel, id } = targetRoute.useParams();
    return <TargetPage key={id} channel={channel} id={id} />;
  }
});

const catalogDetailRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: 'channels/catalogs/$catalog',
  component: () => <CatalogDetailPage code={catalogDetailRoute.useParams().catalog} />
});

const dataQualityRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: 'data-quality',
  validateSearch: (search: Record<string, unknown>): DataQualitySearch => dataQualitySearch(search),
  component: () => {
    const navigate = dataQualityRoute.useNavigate();
    return (
      <DataQualityPage
        search={dataQualityRoute.useSearch()}
        onSearchChange={search => navigate({ search, replace: true })}
      />
    );
  }
});

const translationsRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: 'translations',
  validateSearch: (search: Record<string, unknown>): TranslationsSearch => {
    const status = (['missing', 'outdated', 'in_review', 'at_service'] as const).find(
      candidate => candidate === search['status']
    );
    const locale = search['locale'];
    return {
      ...(typeof locale === 'string' && locale !== '' ? { locale } : {}),
      ...(status ? { status } : {})
    };
  },
  component: () => {
    const navigate = translationsRoute.useNavigate();
    return (
      <TranslationsPage
        search={translationsRoute.useSearch()}
        onSearchChange={search => navigate({ search, replace: true })}
      />
    );
  }
});

const anomaliesRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: 'anomalies',
  component: AnomaliesPage
});

const transfersRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: 'jobs',
  validateSearch: (search: Record<string, unknown>): TransfersSearch => transfersSearch(search),
  component: () => {
    const navigate = transfersRoute.useNavigate();
    return (
      <TransfersPage
        search={transfersRoute.useSearch()}
        onSearchChange={search => navigate({ search, replace: true })}
      />
    );
  }
});

const importExportRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: 'import-export',
  validateSearch: (search: Record<string, unknown>): ImportExportSearch =>
    importExportSearch(search),
  component: () => {
    const navigate = importExportRoute.useNavigate();
    return (
      <ImportExportPage
        search={importExportRoute.useSearch()}
        onSearchChange={search => navigate({ search, replace: true })}
      />
    );
  }
});

/** Import and import sources were pages of their own. */
const importRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: 'import',
  beforeLoad: ({ params }) => {
    throw redirect({
      to: '/$workspace/import-export',
      params,
      search: { tab: 'import' },
      replace: true
    });
  }
});

const importSourcesRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: 'import-sources',
  beforeLoad: ({ params }) => {
    throw redirect({
      to: '/$workspace/import-export',
      params,
      search: { tab: 'sources' },
      replace: true
    });
  }
});

const conflictsRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: 'conflicts',
  validateSearch: (search: Record<string, unknown>): ConflictsSearch => {
    const page = Number(search['page']);
    const status = conflictStatuses.find(candidate => candidate === search['status']);
    return {
      ...(status && status !== 'open' ? { status } : {}),
      ...(typeof search['job'] === 'string' && search['job'] !== '' ? { job: search['job'] } : {}),
      ...(Number.isInteger(page) && page > 1 ? { page } : {})
    };
  },
  component: () => {
    const navigate = conflictsRoute.useNavigate();
    return (
      <ConflictsPage
        search={conflictsRoute.useSearch()}
        onSearchChange={search => navigate({ search, replace: true })}
      />
    );
  }
});

const changesRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: 'changes',
  validateSearch: (search: Record<string, unknown>): ChangesSearch => {
    const page = Number(search['page']);
    const view = CHANGE_VIEWS.find(candidate => candidate === search['view']);
    const run = search['run'];
    const rule = search['rule'];
    return {
      ...(view && view !== 'awaiting' ? { view } : {}),
      ...(typeof run === 'string' && run !== '' ? { run } : {}),
      ...(typeof rule === 'string' && rule !== '' ? { rule } : {}),
      ...(Number.isInteger(page) && page > 1 ? { page } : {})
    };
  },
  component: () => {
    const navigate = changesRoute.useNavigate();
    return (
      <ChangesPage
        search={changesRoute.useSearch()}
        onSearchChange={search => navigate({ search, replace: true })}
      />
    );
  }
});

const tasksRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: 'tasks',
  validateSearch: (search: Record<string, unknown>): TaskSearch => {
    const view = TASK_VIEWS.find(view => view === search['view']);
    const status = TASK_STATUSES.find(status => status === search['status']);
    const page = Number(search['page']);
    return {
      ...(view === undefined ? {} : { view }),
      ...(status === undefined ? {} : { status }),
      ...(Number.isSafeInteger(page) && page > 1 ? { page } : {}),
      ...(typeof search['task'] === 'string' ? { task: search['task'] } : {})
    };
  },
  component: () => {
    const navigate = tasksRoute.useNavigate();
    return (
      <TasksPage
        search={tasksRoute.useSearch()}
        onSearchChange={search => navigate({ search, replace: true })}
      />
    );
  }
});

const familyRoute = createRoute({
  getParentRoute: () => entityTypesRoute,
  path: '$entityTypeId/families/$familyId',
  component: () => {
    const { entityTypeId, familyId } = familyRoute.useParams();
    return <FamilyPage entityTypeId={entityTypeId} familyId={familyId} />;
  }
});

export const router = createRouter({
  defaultNotFoundComponent: () => <p>{t('common.notFound')}</p>,
  routeTree: rootRoute.addChildren([
    loginRoute,
    acceptInviteRoute,
    forgotPasswordRoute,
    resetPasswordRoute,
    protectedRoute.addChildren([
      rootIndexRoute,
      workspacesRoute,
      newWorkspaceRoute,
      portalRoute.addChildren([portalIndexRoute, portalRequestRoute]),
      workspaceRoute.addChildren([
        homeRoute,
        accountRoute,
        catalogRoute,
        gridRoute,
        newEntityRoute,
        entityRoute,
        attributesRoute.addChildren([
          allAttributesRoute,
          newAttributeRoute,
          editAttributeRoute,
          groupAttributesRoute
        ]),
        entityTypesRoute.addChildren([
          entityTypesIndexRoute,
          newEntityTypeRoute,
          entityTypeRoute,
          familyRoute
        ]),
        categoryTreesRoute.addChildren([
          categoryTreesIndexRoute,
          categoryTreeRoute,
          categoryRoute,
          taxonomyUpdateRoute
        ]),
        suggestModelRoute,
        relationTypesRoute,
        newRelationTypeRoute,
        editRelationTypeRoute,
        assetRolesRoute,
        deliveriesRoute,
        liveDeliveriesRoute,
        liveDeliveryRoute,
        releasesRoute,
        newReleaseRoute,
        releaseRoute,
        rulesRoute,
        newRuleRoute,
        editRuleRoute,
        assetsRoute,
        inboxRoute,
        savedViewRoute,
        catalogsRoute,
        channelsRoute,
        channelRoute,
        newTargetRoute,
        targetRoute,
        catalogDetailRoute,
        dataQualityRoute,
        translationsRoute,
        anomaliesRoute,
        transfersRoute,
        importExportRoute,
        importRoute,
        importSourcesRoute,
        conflictsRoute,
        changesRoute,
        tasksRoute,
        settingsRoute.addChildren([
          settingsIndexRoute,
          workspaceSetupRoute,
          localesRoute,
          glossaryRoute,
          spellingRoute,
          membersRoute,
          suppliersRoute,
          supplierRoute,
          serviceAccountsRoute,
          workspaceAppearanceRoute,
          changePolicyRoute,
          releasePolicyRoute,
          usersRoute,
          apiTokensRoute,
          webhooksRoute,
          externalConnectorsRoute,
          aiSettingsRoute,
          modelTransferRoute,
          sharedWorkspacesRoute,
          auditLogRoute,
          jobsRoute
        ])
      ])
    ])
  ])
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
