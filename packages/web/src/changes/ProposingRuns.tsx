import type { ProposingRun } from '@hyllahq/api-types/changeRequestsContract';
import { Button } from '@hyllahq/components/Button';
import { useNavigate } from '@tanstack/react-router';
import { useId, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { format, t } from '../i18n/i18n';
import { ConfirmDialog } from '../lib/ConfirmDialog';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { useDecideRun } from './changeRequestQueries';
import styles from './ChangesPage.module.css';

/** What a bulk action or import proposed, to review one by one or decide together. */
const RunCard = ({
  run,
  onReview
}: {
  run: ProposingRun;
  /** Lists its requests; left out where they are listed already */
  onReview?: (() => void) | undefined;
}) => {
  const workspace = useWorkspaceId();
  const navigate = useNavigate();
  const titleId = useId();
  const commentId = useId();
  const decide = useDecideRun();
  const [asking, setAsking] = useState<'approve' | 'reject' | null>(null);
  const [comment, setComment] = useState('');
  const waiting = t('changes.runWaiting', { count: run.pending });

  const start = (decision: 'approve' | 'reject') =>
    decide.mutate(
      {
        job_run_id: run.job_run_id,
        decision,
        ...(decision === 'reject' ? { comment: comment.trim() } : {})
      },
      {
        // What could not be decided is reported where the job is followed
        onSuccess: started =>
          navigate({ to: '/$workspace/jobs', params: { workspace }, search: { run: started.id } })
      }
    );

  return (
    <li className={styles.request} aria-labelledby={titleId}>
      <div className={styles.summary}>
        <span className={styles.title} id={titleId}>
          {run.title}
        </span>
        <span className={styles.status}>
          {waiting}
          {run.author && ` · ${run.author.name}`}
          {run.submitted_at && ` · ${format().dateTime(run.submitted_at)}`}
        </span>
        <span className={styles.spacer} />
        {onReview && (
          <Button size="sm" variant="ghost" tone="neutral" onClick={onReview}>
            {t('changes.review')}
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          tone="neutral"
          aria-expanded={asking === 'reject'}
          onClick={() => {
            decide.reset();
            setAsking(asking === 'reject' ? null : 'reject');
          }}
        >
          {t('changes.rejectAll')}
        </Button>
        <Button
          size="sm"
          onClick={() => {
            decide.reset();
            setAsking('approve');
          }}
        >
          {t('changes.approveAll')}
        </Button>
      </div>
      {asking === 'reject' && (
        <div className={styles.review}>
          <label htmlFor={commentId}>{t('changes.whyRejectAll')}</label>
          <textarea
            id={commentId}
            className={styles.comment}
            value={comment}
            maxLength={2000}
            onChange={event => setComment(event.target.value)}
          />
          {decide.error && <p role="alert">{errorMessage(decide.error)}</p>}
          <div className={styles.actions}>
            <Button
              size="sm"
              tone="danger"
              disabled={decide.isPending || comment.trim() === ''}
              onClick={() => start('reject')}
            >
              {t('changes.rejectCount', { count: run.pending })}
            </Button>
          </div>
        </div>
      )}
      <ConfirmDialog
        open={asking === 'approve'}
        title={t('changes.approveRun', { run: run.title })}
        description={`${waiting}. ${t('changes.approveRunText')}`}
        error={decide.error ? errorMessage(decide.error) : undefined}
        pending={decide.isPending}
        destructive={false}
        confirmLabel={t('changes.approveCount', { count: run.pending })}
        onConfirm={() => start('approve')}
        onClose={() => {
          decide.reset();
          setAsking(null);
        }}
      />
    </li>
  );
};

export const ProposingRuns = ({
  runs,
  onReview
}: {
  runs: readonly ProposingRun[];
  onReview?: (run: string) => void;
}) => (
  <ul className={styles.list} aria-label={t('changes.fromJobs')}>
    {runs.map(run => (
      <RunCard
        key={run.job_run_id}
        run={run}
        onReview={onReview && (() => onReview(run.job_run_id))}
      />
    ))}
  </ul>
);
