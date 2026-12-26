import type { RecurringDefinition } from '@hyllahq/api-types/recurringContract';
import { useQuery } from '@tanstack/react-query';
import { errorMessage } from '../attributes/attributeQueries';
import { CriteriaSummary } from '../criteria/CriteriaSummary';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './Recurring.module.css';
import { RecurringItem } from './RecurringItem';
import { recurringQuery } from './recurringQueries';

const Records = ({ criteria, subject }: Pick<RecurringDefinition, 'criteria' | 'subject'>) => {
  if (subject.kind !== 'release') return null;
  const { entity_type_id, ids, view_id } = subject.selection;
  if (criteria === null) return <p>{t('recurring.selected', { count: ids?.length ?? 0 })}</p>;
  if (criteria.record_filter === null) {
    return <p className={styles.error}>{t('recurring.viewGone')}</p>;
  }
  return (
    <>
      <p>
        <CriteriaSummary criteria={{ entity_type_id, record_filter: criteria.record_filter }} />
      </p>
      {view_id !== undefined && (
        <p className={styles.muted}>{t('recurring.follows', { view: criteria.view })}</p>
      )}
    </>
  );
};

/** What is released on a schedule in a channel. */
export const RecurringList = ({
  channel,
  onOpenRelease
}: {
  channel: string;
  onOpenRelease: (release: string) => void;
}) => {
  const definitions = useQuery(recurringQuery(useWorkspaceId(), { channel }));
  return (
    <div>
      {definitions.error && <p role="alert">{errorMessage(definitions.error)}</p>}
      {definitions.data?.length === 0 && <p>{t('recurring.none')}</p>}
      {definitions.data?.map(definition => {
        const { subject } = definition;
        if (subject.kind !== 'release') return null;
        return (
          <RecurringItem
            key={definition.id}
            definition={definition}
            name={subject.name}
            onOpenRelease={onOpenRelease}
          >
            <h3>
              {subject.name}
              {subject.locale !== '' && ` · ${subject.locale}`}
            </h3>
            <Records criteria={definition.criteria} subject={subject} />
          </RecurringItem>
        );
      })}
    </div>
  );
};
