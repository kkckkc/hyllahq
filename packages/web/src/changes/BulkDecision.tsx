import {
  CHANGE_REQUEST_DECIDE_MAX,
  type ChangeDecisionResult,
  type ChangeRequest
} from '@hyllahq/api-types/changeRequestsContract';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { useEffect, useId, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { ConfirmDialog } from '../lib/ConfirmDialog';
import { failureText } from './changeFormat';
import { useDecideRequests } from './changeRequestQueries';
import { RecordLink } from './RecordLink';
import styles from './ChangesPage.module.css';

/** The requests chosen to be decided together, by ID; kept while the user turns pages. */
export type Selection = ReadonlyMap<string, ChangeRequest>;

/** Adds or removes requests, up to as many as can be decided together. */
export const withSelected = (
  selection: Selection,
  requests: readonly ChangeRequest[],
  on: boolean
): Selection => {
  const next = new Map(selection);
  for (const request of requests) {
    if (!on) next.delete(request.id);
    else if (next.size < CHANGE_REQUEST_DECIDE_MAX) next.set(request.id, request);
  }
  return next;
};

type Outcome = { request: ChangeRequest; result: ChangeDecisionResult };

const OutcomeList = ({ title, outcomes }: { title: string; outcomes: readonly Outcome[] }) => {
  const titleId = useId();
  if (outcomes.length === 0) return null;
  return (
    <>
      <h3 id={titleId} className={styles.outcomeTitle}>
        {title}
      </h3>
      <ul className={styles.outcomes} aria-labelledby={titleId}>
        {outcomes.map(({ request, result }) => (
          <li key={request.id}>
            {request.title} · <RecordLink entity={request.entity} />
            {result.status === 'failed' && (
              <span className={styles.flag}>{failureText(result)}</span>
            )}
          </li>
        ))}
      </ul>
    </>
  );
};

/** Approves or rejects the selected requests together, and tells how each of them went. */
export const BulkDecision = ({
  shown,
  selection,
  onSelectionChange,
  onDecided
}: {
  /** The requests on this page */
  shown: readonly ChangeRequest[];
  selection: Selection;
  onSelectionChange: (selection: Selection) => void;
  onDecided: () => void;
}) => {
  const commentId = useId();
  const resultId = useId();
  const decide = useDecideRequests();
  const [asking, setAsking] = useState<'approve' | 'reject' | null>(null);
  const [comment, setComment] = useState('');
  const [outcomes, setOutcomes] = useState<readonly Outcome[]>([]);

  const count = selection.size;
  const full = count >= CHANGE_REQUEST_DECIDE_MAX;
  const selectedHere = shown.filter(request => selection.has(request.id)).length;
  const failed = outcomes.filter(({ result }) => result.status === 'failed');
  const approved = outcomes.filter(({ result }) => result.status === 'approved');
  const rejected = outcomes.filter(({ result }) => result.status === 'rejected');
  const approvedText = t('changes.approvedCount', { count: approved.length });
  const rejectedText = t('changes.rejectedCount', { count: rejected.length });
  const failedText = t('changes.failedCount', { count: failed.length });

  const summary = [
    approved.length > 0 && approvedText,
    rejected.length > 0 && rejectedText,
    failed.length > 0 && failedText
  ]
    .filter(Boolean)
    .join('. ');
  const [announced, setAnnounced] = useState('');
  useEffect(() => {
    // Screen readers do not see the page until the dialog has closed
    const timer = setTimeout(() => setAnnounced(summary), 500);
    return () => clearTimeout(timer);
  }, [summary]);

  const ask = (next: typeof asking) => {
    decide.reset();
    setAsking(next);
  };

  const start = (decision: 'approve' | 'reject') =>
    decide.mutate(
      {
        ids: [...selection.keys()],
        decision,
        ...(decision === 'reject' ? { comment: comment.trim() } : {})
      },
      {
        onSuccess: ({ results }) => {
          // Decided requests leave the list, so what they were called is taken from the selection
          setOutcomes(
            results.flatMap(result => {
              const request = selection.get(result.id);
              return request ? [{ request, result }] : [];
            })
          );
          setAsking(null);
          setComment('');
          onDecided();
        }
      }
    );

  return (
    <>
      {/* Always there, so that screen readers announce what appears in it */}
      <p role="status" className={styles.announcement}>
        {announced}
      </p>
      {outcomes.length > 0 && (
        <section className={styles.request} aria-labelledby={resultId}>
          <div className={styles.summary}>
            <h2 id={resultId} className={styles.resultTitle}>
              {t('changes.decisionResult')}
            </h2>
            <span className={styles.spacer} />
            <Button size="sm" variant="ghost" tone="neutral" onClick={() => setOutcomes([])}>
              {t('common.dismiss')}
            </Button>
          </div>
          <OutcomeList title={failedText} outcomes={failed} />
          <OutcomeList title={approvedText} outcomes={approved} />
          <OutcomeList title={rejectedText} outcomes={rejected} />
        </section>
      )}
      {(shown.length > 0 || count > 0) && (
        <div className={styles.bulk}>
          <div className={styles.summary}>
            <Checkbox
              checked={shown.length > 0 && selectedHere === shown.length}
              indeterminate={selectedHere > 0 && selectedHere < shown.length}
              disabled={decide.isPending || (full && selectedHere === 0)}
              // When full, the rest of the page cannot be added, so a click clears it instead
              onCheckedChange={on => onSelectionChange(withSelected(selection, shown, on && !full))}
            >
              {t('common.selectAllOnThisPage')}
            </Checkbox>
            {count > 0 && (
              <>
                <span className={styles.status}>{t('catalog.selected', { total: count })}</span>
                <Button
                  size="sm"
                  variant="ghost"
                  tone="neutral"
                  disabled={decide.isPending}
                  onClick={() => {
                    ask(null);
                    onSelectionChange(new Map());
                  }}
                >
                  {t('catalog.clearSelection')}
                </Button>
              </>
            )}
            <span className={styles.spacer} />
            <Button
              size="sm"
              variant="outline"
              tone="neutral"
              disabled={count === 0 || decide.isPending}
              aria-expanded={asking === 'reject' && count > 0}
              onClick={() => ask(asking === 'reject' ? null : 'reject')}
            >
              {t('changes.rejectSelected')}
            </Button>
            <Button
              size="sm"
              disabled={count === 0 || decide.isPending}
              onClick={() => ask('approve')}
            >
              {t('changes.approveSelected')}
            </Button>
          </div>
          {full && (
            <p className={styles.status}>
              {t('changes.selectionFull', { count: CHANGE_REQUEST_DECIDE_MAX })}
            </p>
          )}
          {asking === 'reject' && count > 0 && (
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
                  {t('changes.rejectCount', { count })}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
      <ConfirmDialog
        open={asking === 'approve'}
        title={t('changes.approveSelectedTitle')}
        description={t('changes.approveSelectedText')}
        error={decide.error ? errorMessage(decide.error) : undefined}
        pending={decide.isPending}
        destructive={false}
        confirmLabel={t('changes.approveCount', { count })}
        onConfirm={() => start('approve')}
        onClose={() => ask(null)}
      />
    </>
  );
};
