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
import { errorMessage } from '../attributes/attributeQueries';
import type { OwnScope } from '../criteria/conditionRows';
import { CriteriaField } from '../criteria/CriteriaField';
import { type EditedCriteria, useCriteria } from '../criteria/useCriteria';
import { t } from '../i18n/i18n';
import { useChannelTargets } from '../targets/targetQueries';
import { matchText } from '../targets/targetText';
import styles from './Releases.module.css';
import { useTargetMatches } from './releaseQueries';

/** Edits the criteria of a release on a copy, which takes their place once it is applied. */
export const ReleaseCriteriaDialog = ({
  entityTypeId,
  criteria,
  targets,
  view,
  own,
  onClose
}: {
  entityTypeId: string;
  criteria: EditedCriteria;
  /** The targets to count the products for */
  targets: readonly string[];
  /** The name of the saved view they are from, if any */
  view: string | null | undefined;
  own?: OwnScope | undefined;
  onClose: () => void;
}) => {
  const copy = useCriteria({
    of: entityTypeId,
    filter: criteria.known ? criteria.filter : null,
    own,
    editing: true
  });
  const matches = useTargetMatches(
    copy.unfinished ? null : { entity_type_id: entityTypeId, record_filter: copy.counted },
    targets
  );
  const known = useChannelTargets().channels.flatMap(one => one.targets);
  const isChanged =
    !criteria.known || JSON.stringify(copy.filter) !== JSON.stringify(criteria.filter);
  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{t('conditions.editCriteria')}</DialogTitle>
          <DialogDescription>{t('releases.editCriteriaText')}</DialogDescription>
        </DialogHeader>
        <DialogForm
          onSubmit={event => {
            event.preventDefault();
            if (copy.unfinished || copy.draft === null) return;
            if (isChanged) criteria.change(copy.draft);
            onClose();
          }}
        >
          <DialogBody>
            <CriteriaField entityTypeId={entityTypeId} criteria={copy} view={view} own={own} />
            {matches.error && <p role="alert">{errorMessage(matches.error)}</p>}
            {!copy.unfinished && matches.data && (
              <ul className={styles.matches} aria-label={t('channels.publicationTargets')}>
                {matches.data.map(match => (
                  <li key={match.target_id} className={styles.match}>
                    <span>
                      {known.find(one => one.id === match.target_id)?.name ?? match.target_id}
                    </span>
                    <span className={styles.hint}>{matchText(match)}</span>
                  </li>
                ))}
              </ul>
            )}
          </DialogBody>
          <DialogActions>
            <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
            <DialogConfirm type="submit" disabled={copy.unfinished}>
              {t('releases.applyCriteria')}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
