import { Button } from '@hyllahq/components/Button';
import { useNavigate } from '@tanstack/react-router';
import { useId, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { format, t } from '../i18n/i18n';
import { ConfirmDialog } from '../lib/ConfirmDialog';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { useDecideRun } from './changeRequestQueries';
import styles from './ChangesPage.module.css';

/** What proposed changes to many records: a bulk action, an import or a rule. */
export type Proposer = {
  from: { run: string } | { rule: string };
  title: string;
  /** Who started it; null for a rule */
  author: { name: string } | null;
  submitted_at: string | null;
  pending: number;
};

/** What one of them proposed, to review one by one or decide together. */
const RunCard = ({
  run,
  onReview
}: {
  run: Proposer;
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
        from: run.from,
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
          {'rule' in run.from && ` · ${t('changes.fromRule')}`}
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
  runs: readonly Proposer[];
  onReview?: (from: Proposer['from']) => void;
}) => (
  <ul className={styles.list} aria-label={t('changes.fromJobs')}>
    {runs.map(run => (
      <RunCard
        key={JSON.stringify(run.from)}
        run={run}
        onReview={onReview && (() => onReview(run.from))}
      />
    ))}
  </ul>
);
