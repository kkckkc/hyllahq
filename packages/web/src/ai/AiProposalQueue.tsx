import type { AiProposal } from '@hyllahq/api-types/aiContract';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useToast } from '@hyllahq/components/Toast';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './Ai.module.css';
import { providerLabel, shownValue } from './aiFormat';
import { proposalQueueQuery, useReviewProposals } from './aiQueries';
import { ModelInput } from './ModelInput';
import { SourceNote } from './SourceNote';

/** The most one review call takes. */
const BATCH = 100;

const scopeOf = ({ locale, channel }: AiProposal) =>
  [locale, channel].filter(part => part !== '*').join(' · ');

/** Every open proposal the user may read, to accept or reject many at once. */
export const AiProposalQueue = () => {
  const workspace = useWorkspaceId();
  const toasts = useToast();
  const queue = useInfiniteQuery(proposalQueueQuery(workspace));
  const review = useReviewProposals();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  /** Why the last review of each proposal failed */
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});

  const proposals = queue.data?.pages.flatMap(page => page.items) ?? [];
  const reviewable = proposals.filter(proposal => proposal.can_review);
  const chosen = reviewable.filter(proposal => selected.has(proposal.id)).slice(0, BATCH);

  const decide = (decision: 'accept' | 'reject', which: AiProposal[]) =>
    review.mutate(
      {
        ids: which.map(proposal => proposal.id),
        decision,
        // Only what is shown as changed is overwritten; a change not yet seen is refused
        overwrite_stale: which.every(proposal => proposal.stale)
      },
      {
        onSuccess: ({ results }) => {
          const failed = results.filter(result => result.status === 'failed');
          setErrors(Object.fromEntries(failed.map(result => [result.id, result.error ?? ''])));
          setSelected(new Set());
          const proposed = results.filter(result => result.status === 'proposed').length;
          const reviewed = results.length - failed.length - proposed;
          if (reviewed > 0) toasts.add({ title: t('ai.reviewed', { count: reviewed }) });
          if (proposed > 0) toasts.add({ title: t('ai.proposedCount', { count: proposed }) });
          if (failed.length > 0) {
            toasts.add({ title: t('ai.failed', { count: failed.length }), type: 'danger' });
          }
        },
        onError: error =>
          toasts.add({
            title: t('ai.couldNotReview'),
            description: errorMessage(error),
            type: 'danger'
          })
      }
    );

  const toggle = (id: string, on: boolean) =>
    setSelected(current => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  if (queue.error) return <p role="alert">{errorMessage(queue.error)}</p>;
  if (!queue.data) return null;
  if (proposals.length === 0) return <p className={styles.muted}>{t('ai.nothingToReview')}</p>;

  return (
    <>
      <div className={styles.actions}>
        <Button
          size="sm"
          disabled={chosen.length === 0 || review.isPending}
          onClick={() => decide('accept', chosen)}
        >
          {chosen.length > 0 && chosen.every(proposal => proposal.must_propose)
            ? t('ai.proposeSelected')
            : t('ai.acceptSelected')}
        </Button>
        <Button
          size="sm"
          variant="outline"
          tone="neutral"
          disabled={chosen.length === 0 || review.isPending}
          onClick={() => decide('reject', chosen)}
        >
          {t('ai.rejectSelected')}
        </Button>
      </div>
      <Table aria-label={t('ai.suggestions')}>
        <TableHeader>
          <TableRow>
            <TableHead>
              <Checkbox
                aria-label={t('ai.selectAll')}
                checked={reviewable.length > 0 && chosen.length === reviewable.length}
                indeterminate={chosen.length > 0 && chosen.length < reviewable.length}
                onCheckedChange={on =>
                  setSelected(new Set(on ? reviewable.slice(0, BATCH).map(p => p.id) : []))
                }
              />
            </TableHead>
            <TableHead>{t('ai.record')}</TableHead>
            <TableHead>{t('common.attribute')}</TableHead>
            <TableHead>{t('ai.current')}</TableHead>
            <TableHead>{t('ai.suggested')}</TableHead>
            <TableHead>{t('ai.from')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {proposals.map(proposal => (
            <TableRow key={proposal.id}>
              <TableCell>
                {proposal.can_review && (
                  <Checkbox
                    aria-label={t('ai.select', {
                      attribute: proposal.attribute.label,
                      record: proposal.entity.title
                    })}
                    checked={selected.has(proposal.id)}
                    onCheckedChange={on => toggle(proposal.id, on)}
                  />
                )}
              </TableCell>
              <TableCell>
                <Link
                  to="/$workspace/catalog/$entityTypeId/$entityId"
                  params={{
                    workspace,
                    entityTypeId: proposal.entity.entity_type_id,
                    entityId: proposal.entity.id
                  }}
                >
                  {proposal.entity.title}
                </Link>
              </TableCell>
              <TableCell>
                {proposal.attribute.label}
                {scopeOf(proposal) && <span className={styles.muted}> · {scopeOf(proposal)}</span>}
              </TableCell>
              <TableCell className={styles.value}>
                {shownValue(proposal.current_value, proposal.attribute.type)}
                {proposal.stale && <div className={styles.meta}>{t('ai.changedSince')}</div>}
              </TableCell>
              <TableCell className={styles.value}>
                {shownValue(proposal.value, proposal.attribute.type)}
                {proposal.must_propose && (
                  <div className={styles.meta}>{t('ai.needsApproval')}</div>
                )}
                {errors[proposal.id] && (
                  <div role="alert" className={styles.meta}>
                    {errors[proposal.id]}
                  </div>
                )}
              </TableCell>
              <TableCell>
                <div className={styles.meta}>
                  {t('ai.by', {
                    provider: providerLabel(proposal.provider),
                    model: proposal.model
                  })}
                </div>
                {proposal.source && <SourceNote source={proposal.source} />}
                <ModelInput input={proposal.input} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {queue.hasNextPage && (
        <div className={styles.actions}>
          <Button
            size="sm"
            variant="ghost"
            tone="neutral"
            disabled={queue.isFetchingNextPage}
            onClick={() => void queue.fetchNextPage()}
          >
            {t('ai.loadMore')}
          </Button>
        </div>
      )}
    </>
  );
};
