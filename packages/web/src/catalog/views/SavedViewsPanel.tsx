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
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@hyllahq/components/ContextMenu';
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../../attributes/attributeQueries';
import { useCan } from '../../auth/workspaceAccess';
import { useWorkspaceId } from '../../workspaces/currentWorkspace';
import { useSavedViewMutations, viewCountQuery } from './savedViewQueries';
import styles from './SavedViews.module.css';
import { isOpenable, type OpenableView } from './viewState';
import { ViewDialog } from './ViewDialog';

/** A view of the list; right-click it for what can be done with it. */
const ViewItem = ({
  entityTypeId,
  view,
  current,
  onOpen,
  onDeleted
}: {
  entityTypeId: string;
  view: SavedView;
  current: boolean;
  onOpen: () => void;
  onDeleted: () => void;
}) => {
  const workspace = useWorkspaceId();
  const isAdmin = useCan('members.manage');
  const count = useQuery(viewCountQuery(workspace, view));
  const { update, remove, watch } = useSavedViewMutations(workspace, entityTypeId);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const canDelete = view.owned || (isAdmin && view.visibility === 'workspace');
  const openable = isOpenable(view);
  const failed = watch.error ?? remove.error;
  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger
          render={
            <button
              type="button"
              className={styles.item}
              aria-current={current}
              // Not disabled, as its menu still works
              aria-disabled={!openable}
              title={openable ? undefined : t('catalog.viewNotOpenable')}
              onClick={openable ? onOpen : undefined}
            />
          }
        >
          <span className={styles.itemName}>{view.name}</span>
          <span className={styles.count}>{count.data ?? '-'}</span>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItem
            disabled={watch.isPending}
            onClick={() => watch.mutate({ id: view.id, watching: !view.watching })}
          >
            {view.watching
              ? t('catalog.notifyingMeWhenItChanges')
              : t('catalog.notifyMeWhenItChanges')}
          </ContextMenuItem>
          {view.owned && (
            <ContextMenuItem
              onClick={() => {
                update.reset();
                setEditing(true);
              }}
            >
              {t('catalog.renameOrShare')}
            </ContextMenuItem>
          )}
          {canDelete && (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem tone="danger" onClick={() => setDeleting(true)}>
                {t('common.delete')}
              </ContextMenuItem>
            </>
          )}
        </ContextMenuContent>
      </ContextMenu>
      {failed && (
        <p role="alert" className={styles.error}>
          {errorMessage(failed)}
        </p>
      )}
      {editing && (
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
                    onDeleted();
                  }
                })
              }
            >
              {t('catalog.deleteView')}
            </DialogConfirm>
          </AlertDialogActions>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};

/** The saved views of a record type: the user's own, then those others shared. */
export const SavedViewsPanel = ({
  entityTypeId,
  views,
  current,
  onOpen,
  onDeleted
}: {
  entityTypeId: string;
  views: readonly SavedView[];
  current: string | undefined;
  onOpen: (view: OpenableView) => void;
  onDeleted: (view: SavedView) => void;
}) => {
  const groups = [
    { title: t('catalog.myViews'), items: views.filter(view => view.owned) },
    { title: t('catalog.sharedWithTheTeam'), items: views.filter(view => !view.owned) }
  ].filter(group => group.items.length > 0);
  if (groups.length === 0) return null;
  return (
    <nav className={styles.panel} aria-label={t('common.savedViews')}>
      {groups.map(group => (
        <div key={group.title} className={styles.group}>
          <span className={styles.groupTitle}>{group.title}</span>
          {group.items.map(view => (
            <ViewItem
              key={view.id}
              entityTypeId={entityTypeId}
              view={view}
              current={current === view.id}
              onOpen={() => isOpenable(view) && onOpen(view)}
              onDeleted={() => onDeleted(view)}
            />
          ))}
        </div>
      ))}
    </nav>
  );
};
