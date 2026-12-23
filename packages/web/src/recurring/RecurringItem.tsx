import type { RecurringDefinition } from '@hyllahq/api-types/recurringContract';
import { Button } from '@hyllahq/components/Button';
import { type ReactNode, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { format, t } from '../i18n/i18n';
import { describeRecurrence, weekdayNames } from '../jobs/jobFormat';
import { ConfirmDialog } from '../lib/ConfirmDialog';
import styles from './Recurring.module.css';
import { RecurringDialog } from './RecurringDialog';
import { RecurringRuns, runResult } from './RecurringRuns';
import { draftOf } from './recurrenceTime';
import { useRecurringAction } from './recurringQueries';

/** When it runs, in the time zone of the user. */
const recurrenceText = (recurrence: RecurringDefinition['recurrence']) => {
  const { type, time, days } = draftOf(recurrence, format().utcOffset(new Date()));
  switch (type) {
    case 'interval':
      return describeRecurrence(recurrence);
    case 'daily':
      return t('recurring.dailyAt', { time });
    case 'weekdays':
      return t('recurring.weekdaysAt', { days: weekdayNames(days), time });
  }
};

/** Something that is repeated: when, what came of it, and what can be done about it. */
export const RecurringItem = ({
  definition,
  name,
  children,
  onOpenRelease
}: {
  definition: RecurringDefinition;
  name: string;
  children?: ReactNode;
  onOpenRelease?: (release: string) => void;
}) => {
  const [open, setOpen] = useState<'edit' | 'delete' | null>(null);
  const [showsRuns, setShowsRuns] = useState(false);
  const action = useRecurringAction(definition.id);
  const { paused, pause_reason, next_run_at, latest_run, running, owner } = definition;
  const button = (what: 'pause' | 'resume' | 'run', label: string) => (
    <Button
      size="sm"
      variant="outline"
      disabled={action.isPending || (what === 'run' && running)}
      onClick={() => action.mutate(what)}
    >
      {label}
    </Button>
  );
  return (
    <section className={styles.item} aria-label={name}>
      <div className={styles.header}>
        <div>
          {children}
          <p>{recurrenceText(definition.recurrence)}</p>
          <p className={styles.muted} role="status">
            {[
              paused
                ? t('recurring.paused')
                : next_run_at && t('recurring.nextRun', { date: format().dateTime(next_run_at) }),
              running && t('recurring.running')
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        <div className={styles.actions}>
          {button('run', t('recurring.runNow'))}
          {paused ? button('resume', t('recurring.resume')) : button('pause', t('recurring.pause'))}
          <Button size="sm" variant="outline" onClick={() => setOpen('edit')}>
            {t('common.edit')}
          </Button>
          <Button size="sm" variant="outline" tone="danger" onClick={() => setOpen('delete')}>
            {t('common.delete')}
          </Button>
        </div>
      </div>
      {action.error && open !== 'delete' && (
        <p className={styles.error} role="alert">
          {errorMessage(action.error)}
        </p>
      )}
      {pause_reason === 'owner_access' ? (
        <p className={styles.error}>{t('recurring.pausedOwner', { owner: owner.name })}</p>
      ) : (
        <p className={styles.muted}>{t('recurring.owner', { owner: owner.name })}</p>
      )}
      <p>
        {latest_run
          ? `${format().dateTime(latest_run.created_at)} · ${runResult(latest_run)}`
          : t('recurring.noRuns')}{' '}
        {latest_run && (
          <Button
            size="sm"
            variant="ghost"
            aria-expanded={showsRuns}
            onClick={() => setShowsRuns(!showsRuns)}
          >
            {t('recurring.runs')}
          </Button>
        )}
      </p>
      {showsRuns && <RecurringRuns id={definition.id} name={name} onOpenRelease={onOpenRelease} />}
      {open === 'edit' && (
        <RecurringDialog
          name={name}
          subject={definition.subject}
          definition={definition}
          onClose={() => setOpen(null)}
        />
      )}
      <ConfirmDialog
        open={open === 'delete'}
        title={t('recurring.deleteTitle', { name })}
        description={t('recurring.deleteHelp')}
        error={action.error ? errorMessage(action.error) : undefined}
        pending={action.isPending}
        confirmLabel={t('common.delete')}
        onConfirm={() => action.mutate('delete', { onSuccess: () => setOpen(null) })}
        onClose={() => setOpen(null)}
      />
    </section>
  );
};
