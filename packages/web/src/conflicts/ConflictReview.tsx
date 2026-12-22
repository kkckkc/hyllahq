import type { ConflictResolution, ValueConflict } from '@hyllahq/api-types/conflictsContract';
import { Button } from '@hyllahq/components/Button';
import { useToast } from '@hyllahq/components/Toast';
import { Link } from '@tanstack/react-router';
import { errorMessage } from '../attributes/attributeQueries';
import { useCanSomewhere } from '../auth/workspaceAccess';
import { displayValue } from '../catalog/levelAttributes';
import { describeProvenance, sourceLabel } from '../catalog/valueProvenance';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { conflictScope, resolutionActions, resolvedMessage } from './conflictFormat';
import { useResolveConflict } from './conflictQueries';
import styles from './ConflictReview.module.css';

/** Who wrote the value set by hand, and when. */
export const Written = ({ provenance }: { provenance: ValueConflict['manual_provenance'] }) => {
  if (!provenance) return null;
  const details = describeProvenance(provenance);
  return (
    <span className={styles.muted} title={details.at}>
      {details.writer}, {details.when}
    </span>
  );
};

/** Settles a conflict and says so, or says why it could not be. */
export const useSettleConflict = () => {
  const toasts = useToast();
  const resolve = useResolveConflict();
  const settle = (conflict: ValueConflict, resolution: ConflictResolution) =>
    resolve.mutate(
      { id: conflict.id, resolution, revision: conflict.revision },
      {
        onSuccess: () => toasts.add({ title: resolvedMessage(resolution, conflict.source) }),
        onError: error =>
          toasts.add({
            title: t('common.couldNotResolveTheConflict'),
            description: errorMessage(error),
            type: 'danger'
          })
      }
    );
  return { pending: resolve.isPending, settle };
};

/** One open conflict with both values side by side and the ways to settle it. */
export const ConflictReview = ({ conflict }: { conflict: ValueConflict }) => {
  const workspace = useWorkspaceId();
  const canResolve = useCanSomewhere('data.edit');
  const { pending, settle } = useSettleConflict();
  const scope = conflictScope(conflict);
  return (
    <div className={styles.review}>
      <p>
        <Link
          to="/$workspace/catalog/$entityTypeId/$entityId"
          params={{
            workspace,
            entityTypeId: conflict.entity.entity_type_id,
            entityId: conflict.entity.id
          }}
        >
          {conflict.entity.title}
        </Link>
        <span className={styles.muted}>
          {' · '}
          {conflict.attribute.label}
          {scope && ` · ${scope}`}
        </span>
      </p>
      <div className={styles.values}>
        <div className={styles.value} data-side="mine">
          <span className={styles.label}>{t('conflicts.setByHand')}</span>
          <span className={styles.content}>{displayValue(conflict.manual_value)}</span>
          <Written provenance={conflict.manual_provenance} />
        </div>
        <div className={styles.value} data-side="upstream">
          <span className={styles.label}>{t('conflicts.upstream')}</span>
          <span className={styles.content}>{displayValue(conflict.upstream_value)}</span>
          <span className={styles.muted}>
            {sourceLabel(conflict.source)}
            {conflict.job && (
              <>
                {' · '}
                <Link to="/$workspace/jobs" params={{ workspace }} search={{ run: conflict.job }}>
                  {t('common.viewImport')}
                </Link>
              </>
            )}
          </span>
        </div>
      </div>
      {canResolve && (
        <div className={styles.actions}>
          {resolutionActions.map(action => (
            <Button
              key={action.resolution}
              variant={action.resolution === 'dismiss' ? 'ghost' : 'outline'}
              tone="neutral"
              title={action.hint}
              disabled={pending}
              onClick={() => settle(conflict, action.resolution)}
            >
              {action.label}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
};
