import { t } from '../i18n/i18n';
import { useQuery } from '@tanstack/react-query';
import { Link, useMatchRoute } from '@tanstack/react-router';
import {
  type NavEntry,
  type NavGroupId,
  type PageId,
  type PageSection,
  childLabel,
  navEntries
} from '../navigation/pages';
import { useAttentionCounts } from '../navigation/useAttentionCounts';
import { useNavContext } from '../navigation/useNavContext';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import type { ReactNode } from 'react';
import { useSidebarExpanded } from './useSidebarExpanded';
import styles from './Sidebar.module.css';
import { UserSection } from './UserSection';
import { WorkspaceSwitcher } from './WorkspaceSwitcher';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

const Icon = ({ children }: { children: ReactNode }) => (
  <svg
    aria-hidden="true"
    width="15"
    height="15"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    {children}
  </svg>
);

const HomeIcon = () => (
  <Icon>
    <path d="m3 10 9-7 9 7v10a2 2 0 0 1-2 2h-4v-6H10v6H5a2 2 0 0 1-2-2z" />
  </Icon>
);

const ProductsIcon = () => (
  <Icon>
    <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
    <path d="M3.27 6.96 12 12.01l8.73-5.05" />
    <path d="M12 22.08V12" />
  </Icon>
);

const EntityTypesIcon = () => (
  <Icon>
    <rect x="3" y="3" width="7" height="7" rx="1" />
    <rect x="14" y="3" width="7" height="7" rx="1" />
    <rect x="3" y="14" width="7" height="7" rx="1" />
    <rect x="14" y="14" width="7" height="7" rx="1" />
  </Icon>
);

const CategoryTreesIcon = () => (
  <Icon>
    <rect x="9" y="3" width="6" height="5" rx="1" />
    <rect x="3" y="16" width="6" height="5" rx="1" />
    <rect x="15" y="16" width="6" height="5" rx="1" />
    <path d="M12 8v4M6 16v-4h12v4" />
  </Icon>
);

const AssetsIcon = () => (
  <Icon>
    <rect x="3" y="3" width="18" height="18" rx="2" />
    <circle cx="9" cy="9" r="2" />
    <path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21" />
  </Icon>
);

const CatalogsIcon = () => (
  <Icon>
    <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />
  </Icon>
);

const ImportIcon = () => (
  <Icon>
    <path d="M12 3v12" />
    <path d="m7 10 5 5 5-5" />
    <path d="M5 21h14" />
  </Icon>
);

const InboxIcon = () => (
  <Icon>
    <path d="M22 12h-6l-2 3h-4l-2-3H2" />
    <path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
  </Icon>
);

const QualityIcon = () => (
  <Icon>
    <path d="M12 2 4 5v6c0 5 3.4 9.4 8 11 4.6-1.6 8-6 8-11V5z" />
    <path d="m9 12 2 2 4-4" />
  </Icon>
);

const SettingsIcon = () => (
  <Icon>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h0a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h0a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v0a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
  </Icon>
);

const Chevron = () => (
  <svg
    aria-hidden="true"
    className={styles.chevron}
    width="10"
    height="10"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.5"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="m6 9 6 6 6-6" />
  </svg>
);

const Section = ({ label, children }: { label?: string; children: ReactNode }) => (
  <div className={styles.section}>
    {label !== undefined && <span className={styles.label}>{label}</span>}
    {children}
  </div>
);

const PAGE_ICONS: Partial<Record<PageId, () => ReactNode>> = {
  home: HomeIcon,
  categories: CategoryTreesIcon,
  assets: AssetsIcon,
  settings: SettingsIcon
};

const GROUP_ICONS: Record<NavGroupId, () => ReactNode> = {
  inbox: InboxIcon,
  model: EntityTypesIcon,
  distribution: CatalogsIcon,
  quality: QualityIcon,
  data: ImportIcon
};

const Count = ({ value, unit }: { value: number; unit: string }) =>
  value > 0 && (
    <span className={styles.count}>
      {value}
      <span className={styles.visuallyHidden}> {unit}</span>
    </span>
  );

const EntryLink = ({ entry }: { entry: NavEntry }) => {
  const workspace = useWorkspaceId();
  const matchRoute = useMatchRoute();
  const groups = useSidebarExpanded();
  const { byPage, total } = useAttentionCounts();
  if (entry.kind === 'page') {
    const PageIcon = PAGE_ICONS[entry.page.id];
    return (
      <Link
        to={entry.page.to}
        params={{ workspace }}
        search={{}}
        activeOptions={entry.page.id === 'home' ? { exact: true } : undefined}
        className={styles.link}
      >
        {PageIcon && <PageIcon />}
        {entry.page.label}
      </Link>
    );
  }
  const GroupIcon = GROUP_ICONS[entry.group.id];
  const unit = t('navigation.unitWaiting');
  if (entry.pages.length === 1) {
    return (
      <Link to={entry.to} params={{ workspace }} search={{}} className={styles.link}>
        <GroupIcon />
        {entry.group.label}
        {entry.group.id === 'inbox' && <Count value={total} unit={unit} />}
      </Link>
    );
  }
  const current = entry.pages.some(page =>
    matchRoute({ to: page.to, params: { workspace }, fuzzy: true })
  );
  // The page the user is on is never hidden
  const expanded = current || groups.has(entry.group.id);
  return (
    <div className={styles.group}>
      <div className={styles.groupHead}>
        <Link
          to={entry.to}
          params={{ workspace }}
          search={{}}
          className={`${styles.link} ${styles.parent}`}
          data-current={current ? 'true' : undefined}
        >
          <GroupIcon />
          {entry.group.label}
          {!expanded && entry.group.id === 'inbox' && <Count value={total} unit={unit} />}
        </Link>
        <button
          type="button"
          className={styles.fold}
          aria-label={t('navigation.pagesOf', { group: entry.group.label })}
          aria-expanded={expanded}
          data-expanded={expanded}
          disabled={current}
          onClick={() => groups.toggle(entry.group.id)}
        >
          <Chevron />
        </button>
      </div>
      {expanded && (
        <div className={styles.children}>
          {entry.pages.map(page => {
            const count = byPage[page.id];
            return (
              <Link
                key={page.id}
                to={page.to}
                params={{ workspace }}
                search={{}}
                className={styles.link}
              >
                {childLabel(page)}
                {count !== undefined && <Count value={count.value} unit={count.unit} />}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
};

export const Sidebar = () => {
  const workspace = useWorkspaceId();
  const entityTypes = useQuery(entityTypesQuery(workspace));
  const context = useNavContext();
  const entries = (section: PageSection) =>
    navEntries(context, section).map(entry => (
      <EntryLink key={entry.kind === 'page' ? entry.page.id : entry.group.id} entry={entry} />
    ));
  return (
    <div className={styles.sidebar}>
      <WorkspaceSwitcher />
      <nav aria-label={t('routes.main')} className={styles.menu}>
        <Section>{entries('top')}</Section>
        <Section label={t('common.products')}>
          {(entityTypes.data ?? []).map(entityType => (
            <Link
              key={entityType.id}
              to="/$workspace/catalog/$entityTypeId"
              params={{ workspace, entityTypeId: entityType.id }}
              className={styles.link}
            >
              <ProductsIcon />
              {entityType.label}
            </Link>
          ))}
          {entries('products')}
        </Section>
        <Section label={t('navigation.manage')}>{entries('manage')}</Section>
        <Section>{entries('system')}</Section>
      </nav>
      <UserSection />
    </div>
  );
};
