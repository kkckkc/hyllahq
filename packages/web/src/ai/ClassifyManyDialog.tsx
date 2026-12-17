import type { BulkSelection } from '@hyllahq/api-types/bulkActionsContract';
import { Button } from '@hyllahq/components/Button';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { Link } from '@tanstack/react-router';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { rich } from '../i18n/rich';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './Ai.module.css';
import { useClassifyMany } from './aiQueries';
import { ClassifyFields, useClassifyDraft } from './ClassifyFields';

/** Asks AI to classify every selected record, in a job; what it proposes is kept for review. */
export const ClassifyManyDialog = ({
  selection,
  selectionLabel,
  onClose
}: {
  selection: BulkSelection;
  /** What is selected, as the user reads it */
  selectionLabel: string;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const draft = useClassifyDraft();
  const start = useClassifyMany();

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('ai.suggestClassification')}</DialogTitle>
          <DialogDescription>{selectionLabel}</DialogDescription>
        </DialogHeader>
        {start.data ? (
          <>
            <DialogBody>
              <p role="status">
                {rich(t('ai.classifyRunsInBackground'), {
                  name: <strong>{start.data.name}</strong>
                })}
              </p>
            </DialogBody>
            <DialogActions>
              <Button variant="outline" onClick={onClose}>
                {t('common.close')}
              </Button>
              <Link to="/$workspace/jobs" params={{ workspace }} search={{ run: start.data.id }}>
                <Button>{t('catalog.openInJobs')}</Button>
              </Link>
            </DialogActions>
          </>
        ) : (
          <>
            <DialogBody>
              <div className={styles.popover}>
                <p className={styles.muted}>{t('ai.classifyManyHint')}</p>
                <ClassifyFields draft={draft} />
                {start.error && (
                  <p role="alert">
                    {t('ai.couldNotStartClassifying')}: {errorMessage(start.error)}
                  </p>
                )}
              </div>
            </DialogBody>
            <DialogActions>
              <Button variant="outline" onClick={onClose}>
                {t('common.cancel')}
              </Button>
              <Button
                disabled={!draft.options || start.isPending}
                onClick={() => draft.options && start.mutate({ selection, ...draft.options })}
              >
                {t('ai.start')}
              </Button>
            </DialogActions>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
};
