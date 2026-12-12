import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useCanSomewhere } from '../auth/workspaceAccess';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { unreadNotificationsQuery } from '../notifications/notificationQueries';
import { changeCountQuery } from '../changes/changeRequestQueries';
import { openConflictCountQuery } from '../conflicts/conflictQueries';
import type { ReactNode } from 'react';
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

const AttributesIcon = () => (
  <Icon>
    <path d="M12 2H2v10l9.29 9.29a1 1 0 0 0 1.41 0l8.59-8.59a1 1 0 0 0 0-1.41z" />
    <circle cx="7" cy="7" r="1" />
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

const RelationTypesIcon = () => (
  <Icon>
    <circle cx="5" cy="12" r="2" />
    <circle cx="19" cy="6" r="2" />
    <circle cx="19" cy="18" r="2" />
    <path d="M7 12l10-5M7 12l10 5" />
  </Icon>
);

const CatalogsIcon = () => (
  <Icon>
    <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />
  </Icon>
);

const ChannelsIcon = () => (
  <Icon>
    <path d="M4.9 19.1a10 10 0 0 1 0-14.2M19.1 4.9a10 10 0 0 1 0 14.2M8.1 15.9a5.5 5.5 0 0 1 0-7.8M15.9 8.1a5.5 5.5 0 0 1 0 7.8" />
    <circle cx="12" cy="12" r="1.5" />
  </Icon>
);

const CompletenessIcon = () => (
  <Icon>
    <circle cx="12" cy="12" r="9" />
    <path d="M8 12.5l2.7 2.7L16 9.5" />
  </Icon>
);

const ImportIcon = () => (
  <Icon>
    <path d="M12 3v12" />
    <path d="m7 10 5 5 5-5" />
    <path d="M5 21h14" />
  </Icon>
);

const ImportSourcesIcon = () => (
  <Icon>
    <ellipse cx="12" cy="5" rx="8" ry="3" />
    <path d="M4 5v6c0 1.7 3.6 3 8 3s8-1.3 8-3V5" />
    <path d="M4 11v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6" />
  </Icon>
);

const ChangesIcon = () => (
  <Icon>
    <path d="M4 12.5 9 17.5 20 6.5" />
  </Icon>
);

const ConflictsIcon = () => (
  <Icon>
    <path d="M7 4v10" />
    <path d="m4 11 3 3 3-3" />
    <path d="M17 20V10" />
    <path d="m14 13 3-3 3 3" />
  </Icon>
);

const JobsIcon = () => (
  <Icon>
    <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
  </Icon>
);

const InboxIcon = () => (
  <Icon>
    <path d="M22 12h-6l-2 3h-4l-2-3H2" />
    <path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
  </Icon>
);

const SettingsIcon = () => (
  <Icon>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h0a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h0a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v0a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
  </Icon>
);

const Section = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className={styles.section}>
    <span className={styles.label}>{label}</span>
    {children}
  </div>
);

export const Sidebar = () => {
  const workspace = useWorkspaceId();
  const entityTypes = useQuery(entityTypesQuery(workspace));
  const canImport = useCanSomewhere('data.edit');
  const unreadNotifications = useQuery(unreadNotificationsQuery(workspace)).data ?? 0;
  const openConflicts = useQuery(openConflictCountQuery(workspace)).data?.open ?? 0;
  const awaitingApproval = useQuery(changeCountQuery(workspace)).data?.awaiting_me ?? 0;
  return (
    <div className={styles.sidebar}>
      <WorkspaceSwitcher />
      <nav aria-label="Main" className={styles.menu}>
        <div className={styles.section}>
          <Link
            to="/$workspace"
            params={{ workspace }}
            activeOptions={{ exact: true }}
            className={styles.link}
          >
            <HomeIcon />
            Home
          </Link>
          <Link to="/$workspace/inbox" params={{ workspace }} className={styles.link}>
            <InboxIcon />
            Inbox
            {unreadNotifications > 0 && (
              <span className={styles.count}>
                {unreadNotifications}
                <span className={styles.visuallyHidden}> unread</span>
              </span>
            )}
          </Link>
        </div>
        <Section label="Products">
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
          <Link to="/$workspace/category-trees" params={{ workspace }} className={styles.link}>
            <CategoryTreesIcon />
            Categories
          </Link>
          <Link to="/$workspace/assets" params={{ workspace }} className={styles.link}>
            <AssetsIcon />
            Assets
          </Link>
          <Link to="/$workspace/changes" params={{ workspace }} search={{}} className={styles.link}>
            <ChangesIcon />
            Changes
            {awaitingApproval > 0 && (
              <span className={styles.count}>
                {awaitingApproval}
                <span className={styles.visuallyHidden}> to approve</span>
              </span>
            )}
          </Link>
        </Section>
        <Section label="Model">
          <Link to="/$workspace/attributes" params={{ workspace }} className={styles.link}>
            <AttributesIcon />
            Attributes
          </Link>
          <Link to="/$workspace/entity-types" params={{ workspace }} className={styles.link}>
            <EntityTypesIcon />
            Entity types
          </Link>
          <Link to="/$workspace/relation-types" params={{ workspace }} className={styles.link}>
            <RelationTypesIcon />
            Relation types
          </Link>
          <Link to="/$workspace/asset-roles" params={{ workspace }} className={styles.link}>
            <AssetsIcon />
            Asset roles
          </Link>
        </Section>
        <Section label="Distribution">
          <Link to="/$workspace/catalogs" params={{ workspace }} className={styles.link}>
            <CatalogsIcon />
            Catalogs
          </Link>
          <Link to="/$workspace/channels" params={{ workspace }} className={styles.link}>
            <ChannelsIcon />
            Channels
          </Link>
          <Link to="/$workspace/completeness" params={{ workspace }} className={styles.link}>
            <CompletenessIcon />
            Completeness
          </Link>
        </Section>
        <Section label="Data in & out">
          {canImport && (
            <Link to="/$workspace/import" params={{ workspace }} className={styles.link}>
              <ImportIcon />
              Import
            </Link>
          )}
          <Link to="/$workspace/import-sources" params={{ workspace }} className={styles.link}>
            <ImportSourcesIcon />
            Import sources
          </Link>
          <Link
            to="/$workspace/conflicts"
            params={{ workspace }}
            search={{}}
            className={styles.link}
          >
            <ConflictsIcon />
            Conflicts
            {openConflicts > 0 && (
              <span className={styles.count}>
                {openConflicts}
                <span className={styles.visuallyHidden}> to review</span>
              </span>
            )}
          </Link>
          <Link to="/$workspace/jobs" params={{ workspace }} search={{}} className={styles.link}>
            <JobsIcon />
            Jobs
          </Link>
        </Section>
        <Section label="System">
          <Link to="/$workspace/settings" params={{ workspace }} className={styles.link}>
            <SettingsIcon />
            Settings
          </Link>
        </Section>
      </nav>
      <UserSection />
    </div>
  );
};
