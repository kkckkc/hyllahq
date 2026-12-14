import { t } from '../../i18n/i18n';
import type { SavedView } from '@hyllahq/api-types/savedViewsContract';
import { useQuery } from '@tanstack/react-query';
import { useWorkspaceId } from '../../workspaces/currentWorkspace';
import { viewCountQuery } from './savedViewQueries';
import styles from './SavedViews.module.css';

const ViewItem = ({
  view,
  current,
  onOpen
}: {
  view: SavedView;
  current: boolean;
  onOpen: () => void;
}) => {
  const workspace = useWorkspaceId();
  const count = useQuery(viewCountQuery(workspace, view));
  return (
    <button type="button" className={styles.item} aria-current={current} onClick={onOpen}>
      <span className={styles.itemName}>{view.name}</span>
      <span className={styles.count}>{count.data ?? '-'}</span>
    </button>
  );
};

/** The saved views of a record type: the user's own, then those others shared. */
export const SavedViewsPanel = ({
  views,
  current,
  onOpen,
  onClear
}: {
  views: readonly SavedView[];
  current: string | undefined;
  onOpen: (view: SavedView) => void;
  onClear: () => void;
}) => {
  const groups = [
    { title: t('catalog.myViews'), items: views.filter(view => view.owned) },
    { title: t('catalog.sharedWithTheTeam'), items: views.filter(view => !view.owned) }
  ].filter(group => group.items.length > 0);
  return (
    <nav className={styles.panel} aria-label={t('common.savedViews')}>
      <button
        type="button"
        className={styles.item}
        aria-current={current === undefined}
        onClick={onClear}
      >
        <span className={styles.itemName}>{t('common.allRecords')}</span>
      </button>
      {groups.map(group => (
        <div key={group.title} className={styles.group}>
          <span className={styles.groupTitle}>{group.title}</span>
          {group.items.map(view => (
            <ViewItem
              key={view.id}
              view={view}
              current={current === view.id}
              onOpen={() => onOpen(view)}
            />
          ))}
        </div>
      ))}
    </nav>
  );
};
