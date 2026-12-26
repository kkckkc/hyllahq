import { t } from '../../i18n/i18n';
import type { SavedView } from '@hyllahq/api-types/savedViewsContract';
import { Button } from '@hyllahq/components/Button';
import { errorMessage } from '../../attributes/attributeQueries';
import { useWorkspaceId } from '../../workspaces/currentWorkspace';
import type { CatalogSearch } from '../CatalogPage';
import { filterOf } from '../searchFilter';
import { useSavedViewMutations } from './savedViewQueries';
import styles from './SavedViews.module.css';
import { ViewDialog } from './ViewDialog';
import { differsFromView, isOpenable, viewSearch } from './viewState';

const ownership = (view: SavedView) => {
  if (!view.owned) return t('catalog.sharedBy', { user: view.owner_name });
  return view.visibility === 'workspace' ? t('catalog.mineShared') : t('catalog.mine');
};

/** The open view and saving the changes made to it, or saving what the list shows as a new one. */
export const ViewBar = ({
  entityTypeId,
  view,
  search,
  onSearchChange,
  saving,
  onSavingChange
}: {
  entityTypeId: string;
  view: SavedView | undefined;
  search: CatalogSearch;
  onSearchChange: (search: CatalogSearch) => void;
  /** Whether the dialog that saves what the list shows as a new view is open; opened from the page menu */
  saving: boolean;
  onSavingChange: (saving: boolean) => void;
}) => {
  const workspace = useWorkspaceId();
  const { create, update } = useSavedViewMutations(workspace, entityTypeId);
  const shown = { query: filterOf(search), columns: search.columns ?? null };
  const changed = view !== undefined && differsFromView(search, view);
  const failed = update.error;
  const closeSaving = () => {
    create.reset();
    onSavingChange(false);
  };

  return (
    <div className={styles.bar}>
      {view && (
        <span className={styles.meta}>
          {ownership(view)}
          {changed && t('catalog.changed')}
        </span>
      )}
      <span className={styles.spacer} />
      {view?.owned && changed && (
        <Button
          size="sm"
          disabled={update.isPending}
          onClick={() => update.mutate({ id: view.id, ...shown })}
        >
          {t('catalog.saveChanges')}
        </Button>
      )}
      {failed && !saving && (
        <p role="alert" className={styles.error}>
          {errorMessage(failed)}
        </p>
      )}

      {saving && (
        <ViewDialog
          title={t('catalog.saveView')}
          initial={{ name: '', visibility: 'private' }}
          error={create.error}
          pending={create.isPending}
          onClose={closeSaving}
          onSave={fields =>
            create.mutate(
              { ...fields, ...shown },
              {
                onSuccess: saved => {
                  closeSaving();
                  if (isOpenable(saved)) onSearchChange(viewSearch(saved));
                }
              }
            )
          }
        />
      )}
    </div>
  );
};
