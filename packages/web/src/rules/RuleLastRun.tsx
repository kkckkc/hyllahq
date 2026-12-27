import type { Rule, RuleActivity } from '@hyllahq/api-types/rulesContract';
import { Button } from '@hyllahq/components/Button';
import { useState } from 'react';
import { useCan } from '../auth/workspaceAccess';
import { relativeTime } from '../catalog/relativeTime';
import { t } from '../i18n/i18n';
import { runProgress } from '../jobs/jobFormat';
import { RuleRunErrors } from './RuleRunErrors';
import styles from './RuleStatus.module.css';

type Run = NonNullable<RuleActivity['last_run']>;

const runLabel = ({ status, at, progress }: Run) => {
  const done = progress && runProgress(progress);
  const when = relativeTime(at);
  return {
    queued: t('rules.runQueued'),
    running: done ? t('rules.runProgress', { progress: done }) : t('rules.runRunning'),
    succeeded: when,
    failed: t('rules.runFailed', { when }),
    cancelled: t('rules.runCancelled', { when })
  }[status];
};

/** When a rule last ran over all records, and those it had a problem with. */
export const RuleLastRun = ({ rule, run }: { rule: Rule; run: Run }) => {
  const [open, setOpen] = useState(false);
  const canEdit = useCan('schema.edit');
  const failed = run.failed ?? 0;
  const count = t('rules.runErrors', { count: failed });
  return (
    <span className={styles.run}>
      <span className={run.status === 'failed' ? styles.failed : undefined}>{runLabel(run)}</span>
      {failed > 0 &&
        (canEdit ? (
          <Button
            type="button"
            variant="ghost"
            tone="danger"
            size="sm"
            aria-haspopup="dialog"
            onClick={() => setOpen(true)}
          >
            {count}
          </Button>
        ) : (
          <span className={styles.failed}>{count}</span>
        ))}
      {canEdit && <RuleRunErrors rule={rule} at={run.at} open={open} onOpenChange={setOpen} />}
    </span>
  );
};
