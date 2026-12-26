import type { WorkspacePublication } from '@hyllahq/api-types/workspacePublicationsContract';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogForm,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { errorMessage } from '../attributes/attributeQueries';
import { CriteriaField } from '../criteria/CriteriaField';
import { useCriteria } from '../criteria/useCriteria';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { withSelection } from './publicationFormat';
import { publicationsKey } from './publicationQueries';
import { SelectionCounts } from './SelectionCounts';
import styles from './SharedWorkspaces.module.css';

/** Changes which records of a type a publication has, for a view it follows as a copy. */
export const PublicationCriteriaDialog = ({
  publication,
  selection: { entity_type_id, record_filter, view },
  type,
  onClose
}: {
  publication: WorkspacePublication;
  selection: WorkspacePublication['selections'][number];
  /** What records of the type are called */
  type: string;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const client = useQueryClient();
  const criteria = useCriteria({
    of: entity_type_id,
    filter: view?.record_filter ?? record_filter ?? null,
    editing: true
  });
  const save = useMutation({
    mutationFn: () =>
      api.publications.update({
        workspace,
        id: publication.id,
        name: publication.name,
        selections: withSelection(
          publication.selections,
          { entity_type_id, record_filter: criteria.filter },
          'replace'
        )
      }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: publicationsKey(workspace) });
      onClose();
    }
  });
  return (
    <Dialog open onOpenChange={open => !open && !save.isPending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('workspacePublications.editCriteriaOf', { type })}</DialogTitle>
          <DialogDescription>{t('workspacePublications.editCriteriaHelp')}</DialogDescription>
        </DialogHeader>
        <DialogForm
          onSubmit={event => {
            event.preventDefault();
            if (!criteria.unfinished) save.mutate();
          }}
        >
          <DialogBody>
            {save.error && (
              <p className={styles.error} role="alert">
                {errorMessage(save.error)}
              </p>
            )}
            <CriteriaField entityTypeId={entity_type_id} criteria={criteria} view={view?.name} />
            <SelectionCounts selection={{ entity_type_id, record_filter: criteria.counted }} />
          </DialogBody>
          <DialogActions>
            <DialogCancel onClick={onClose} disabled={save.isPending}>
              {t('common.cancel')}
            </DialogCancel>
            <DialogConfirm type="submit" disabled={criteria.unfinished || save.isPending}>
              {t('common.save')}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
