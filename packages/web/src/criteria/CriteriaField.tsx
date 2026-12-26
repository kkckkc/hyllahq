import type { RecordFilter } from '@hyllahq/api-types/recordFilter';
import { Button } from '@hyllahq/components/Button';
import { useEffect, useRef } from 'react';
import { t } from '../i18n/i18n';
import styles from './ConditionEditor.module.css';
import type { OwnScope } from './conditionRows';
import { CriteriaEditor } from './CriteriaEditor';
import { CriteriaSummary } from './CriteriaSummary';
import type { EditedCriteria } from './useCriteria';

/** Criteria in words, which can be edited in place. Of a saved view that is followed, a copy is. */
export const CriteriaField = ({
  entityTypeId,
  criteria,
  shown = criteria.filter,
  view,
  own
}: {
  entityTypeId: string;
  criteria: EditedCriteria;
  /** The criteria as they are used, when that is not quite as they are given */
  shown?: RecordFilter | undefined;
  /** The name of the saved view they are from, if any */
  view?: string | null | undefined;
  own?: OwnScope | undefined;
}) => {
  const { draft, edit, undo, change, unfinished } = criteria;
  const field = useRef<HTMLDivElement>(null);
  const switched = useRef(false);
  const editing = draft !== null;

  // The button that was used is gone, so what took its place is where the user goes on
  // biome-ignore lint/correctness/useExhaustiveDependencies: only after switching
  useEffect(() => {
    if (!switched.current) return;
    switched.current = false;
    field.current?.querySelector<HTMLElement>('select, button')?.focus();
  }, [editing]);
  const switchTo = (action: () => void) => () => {
    switched.current = true;
    action();
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset would put a border around it
    <div ref={field} role="group" aria-label={t('conditions.criteria')} className={styles.field}>
      {editing ? (
        <>
          {view != null && <p className={styles.muted}>{t('conditions.copyOfView', { view })}</p>}
          <CriteriaEditor
            entityTypeId={entityTypeId}
            draft={draft}
            noneText={t('conditions.everyRecord')}
            own={own}
            onChange={change}
          />
          {unfinished && <p className={styles.muted}>{t('conditions.finishFirst')}</p>}
          {undo && (
            <Button
              type="button"
              variant="ghost"
              tone="neutral"
              size="sm"
              className={styles.add}
              onClick={switchTo(undo)}
            >
              {t('conditions.undoChanges')}
            </Button>
          )}
        </>
      ) : (
        <>
          {criteria.known && (
            <p>
              <CriteriaSummary criteria={{ entity_type_id: entityTypeId, record_filter: shown }} />
            </p>
          )}
          <Button
            type="button"
            variant="outline"
            tone="neutral"
            size="sm"
            className={styles.add}
            onClick={switchTo(edit)}
          >
            {t(view != null ? 'conditions.editCopy' : 'conditions.editCriteria')}
          </Button>
        </>
      )}
    </div>
  );
};
