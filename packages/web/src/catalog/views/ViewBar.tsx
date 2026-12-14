import { t } from '../../i18n/i18n';
import type { SavedView } from '@hyllahq/api-types/savedViewsContract';
import {
  AlertDialog,
  AlertDialogActions,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle
} from '@hyllahq/components/AlertDialog';
import { Button } from '@hyllahq/components/Button';
import { useState } from 'react';
import { errorMessage } from '../../attributes/attributeQueries';
import { useCan } from '../../auth/workspaceAccess';
import { useWorkspaceId } from '../../workspaces/currentWorkspace';
import type { CatalogSearch } from '../CatalogPage';
import { filterOf } from '../searchFilter';
import { useSavedViewMutations } from './savedViewQueries';
import styles from './SavedViews.module.css';
import { ViewDialog } from './ViewDialog';
import { differsFromView, viewSearch } from './viewState';

const ownership = (view: SavedView) => {
  if (!view.owned) return t('catalog.sharedBy', { user: view.owner_name });
  return view.visibility === 'workspace' ? t('catalog.mineShared') : t('catalog.mine');
};

/** The open view and what can be done with it, or saving what the list shows as one. */
export const ViewBar = ({
  entityTypeId,
  view,
  search,
  onSearchChange
}: {
  entityTypeId: string;
  view: SavedView | undefined;
  search: CatalogSearch;
  onSearchChange: (search: CatalogSearch) => void;
}) => {
  const workspace = useWorkspaceId();
  const isAdmin = useCan('members.manage');
  const { create, update, remove, watch } = useSavedViewMutations(workspace, entityTypeId);
  const [dialog, setDialog] = useState<'create' | 'edit' | null>(null);
  const [deleting, setDeleting] = useState(false);
  const shown = { query: filterOf(search), columns: search.columns ?? null };
  const changed = view !== undefined && differsFromView(search, view);
  const failed = update.error ?? watch.error ?? remove.error;
  const openDialog = (mode: 'create' | 'edit') => {
    create.reset();
    update.reset();
    setDialog(mode);
  };

  return (
    <div className={styles.bar}>
      {view && (
        <>
          <h2 className={styles.name}>{view.name}</h2>
          <span className={styles.meta}>
            {ownership(view)}
            {changed && t('catalog.changed')}
          </span>
        </>
      )}
      <span className={styles.spacer} />
      {view && (
        <Button
          size="sm"
          variant="outline"
          tone="neutral"
          aria-pressed={view.watching}
          disabled={watch.isPending}
          onClick={() => watch.mutate({ id: view.id, watching: !view.watching })}
        >
          {view.watching
            ? t('catalog.notifyingMeWhenItChanges')
            : t('catalog.notifyMeWhenItChanges')}
        </Button>
      )}
      {view?.owned && changed && (
        <Button
          size="sm"
          disabled={update.isPending}
          onClick={() => update.mutate({ id: view.id, ...shown })}
        >
          {t('catalog.saveChanges')}
        </Button>
      )}
      {(view === undefined || changed) && (
        <Button size="sm" variant="outline" tone="neutral" onClick={() => openDialog('create')}>
          {view ? t('catalog.saveAsNewView') : t('catalog.saveView')}
        </Button>
      )}
      {view?.owned && (
        <Button size="sm" variant="ghost" tone="neutral" onClick={() => openDialog('edit')}>
          {t('catalog.renameOrShare')}
        </Button>
      )}
      {view && (view.owned || (isAdmin && view.visibility === 'workspace')) && (
        <Button size="sm" variant="ghost" tone="neutral" onClick={() => setDeleting(true)}>
          {t('common.delete')}
        </Button>
      )}
      {failed && !dialog && (
        <p role="alert" className={styles.error}>
          {errorMessage(failed)}
        </p>
      )}

      {dialog === 'create' && (
        <ViewDialog
          title={t('catalog.saveView')}
          initial={{ name: '', visibility: 'private' }}
          error={create.error}
          pending={create.isPending}
          onClose={() => setDialog(null)}
          onSave={fields =>
            create.mutate(
              { ...fields, ...shown },
              {
                onSuccess: saved => {
                  setDialog(null);
                  onSearchChange(viewSearch(saved));
                }
              }
            )
          }
        />
      )}
      {dialog === 'edit' && view && (
        <ViewDialog
          title={t('catalog.renameOrShare')}
          initial={view}
          error={update.error}
          pending={update.isPending}
          onClose={() => setDialog(null)}
          onSave={fields =>
            update.mutate({ id: view.id, ...fields }, { onSuccess: () => setDialog(null) })
          }
        />
      )}
      {view && (
        <AlertDialog open={deleting} onOpenChange={setDeleting}>
          <AlertDialogContent>
            <AlertDialogTitle>{t('catalog.delete3', { view: view.name })}</AlertDialogTitle>
            <AlertDialogDescription>
              {view.visibility === 'workspace'
                ? t('catalog.itDisappearsForEveryoneIn')
                : t('catalog.theRecordsStayAsThey')}
            </AlertDialogDescription>
            <AlertDialogActions>
              <AlertDialogClose render={<Button variant="ghost" tone="neutral" />}>
                {t('common.cancel')}
              </AlertDialogClose>
              <Button
                disabled={remove.isPending}
                onClick={() =>
                  remove.mutate(view.id, {
                    onSuccess: () => {
                      setDeleting(false);
                      onSearchChange({ ...search, view: undefined });
                    }
                  })
                }
              >
                {t('catalog.deleteView')}
              </Button>
            </AlertDialogActions>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </div>
  );
};
