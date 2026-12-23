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
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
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
  const isAdmin = useCan('members.manage');
  const { create, update, remove, watch } = useSavedViewMutations(workspace, entityTypeId);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const shown = { query: filterOf(search), columns: search.columns ?? null };
  const changed = view !== undefined && differsFromView(search, view);
  const failed = update.error ?? watch.error ?? remove.error;
  const closeSaving = () => {
    create.reset();
    onSavingChange(false);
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
      {view?.owned && (
        <Button
          size="sm"
          variant="ghost"
          tone="neutral"
          onClick={() => {
            update.reset();
            setEditing(true);
          }}
        >
          {t('catalog.renameOrShare')}
        </Button>
      )}
      {view && (view.owned || (isAdmin && view.visibility === 'workspace')) && (
        <Button size="sm" variant="ghost" tone="neutral" onClick={() => setDeleting(true)}>
          {t('common.delete')}
        </Button>
      )}
      {failed && !editing && !saving && (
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
                  onSearchChange(viewSearch(saved));
                }
              }
            )
          }
        />
      )}
      {editing && view && (
        <ViewDialog
          title={t('catalog.renameOrShare')}
          initial={view}
          error={update.error}
          pending={update.isPending}
          onClose={() => setEditing(false)}
          onSave={fields =>
            update.mutate({ id: view.id, ...fields }, { onSuccess: () => setEditing(false) })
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
              <AlertDialogClose render={<DialogCancel />}>{t('common.cancel')}</AlertDialogClose>
              <DialogConfirm
                destructive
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
              </DialogConfirm>
            </AlertDialogActions>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </div>
  );
};
