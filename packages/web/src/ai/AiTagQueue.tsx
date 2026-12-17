import type { AiTagProposal } from '@hyllahq/api-types/aiContract';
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
import { useState } from 'react';
import { assetThumbnailUrl } from '../assets/assetFiles';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './Ai.module.css';
import { providerLabel } from './aiFormat';
import { tagQueueQuery, useReviewTags } from './aiQueries';

/** The most one review call takes. */
const BATCH = 100;

/** Every open tag proposal, to accept or reject many at once. */
export const AiTagQueue = () => {
  const workspace = useWorkspaceId();
  const toasts = useToast();
  const queue = useInfiniteQuery(tagQueueQuery(workspace));
  const review = useReviewTags();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  /** Why the last review of each proposal failed */
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});

  const proposals = queue.data?.pages.flatMap(page => page.items) ?? [];
  const reviewable = proposals.filter(proposal => proposal.can_review);
  const chosen = reviewable.filter(proposal => selected.has(proposal.id)).slice(0, BATCH);

  const decide = (decision: 'accept' | 'reject', which: AiTagProposal[]) =>
    review.mutate(
      { ids: which.map(proposal => proposal.id), decision },
      {
        onSuccess: ({ results }) => {
          const failed = results.filter(result => result.status === 'failed');
          setErrors(Object.fromEntries(failed.map(result => [result.id, result.error ?? ''])));
          setSelected(new Set());
          if (results.length > failed.length) {
            toasts.add({ title: t('ai.reviewed', { count: results.length - failed.length }) });
          }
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
  if (proposals.length === 0) return <p className={styles.muted}>{t('ai.noTagsToReview')}</p>;

  return (
    <>
      <div className={styles.actions}>
        <Button
          size="sm"
          disabled={chosen.length === 0 || review.isPending}
          onClick={() => decide('accept', chosen)}
        >
          {t('ai.acceptSelected')}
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
      <Table aria-label={t('ai.suggestedTags')}>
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
            <TableHead>{t('ai.image')}</TableHead>
            <TableHead>{t('ai.tag')}</TableHead>
            <TableHead>{t('ai.from')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {proposals.map(proposal => (
            <TableRow key={proposal.id}>
              <TableCell>
                {proposal.can_review && (
                  <Checkbox
                    aria-label={t('ai.selectTag', {
                      tag: proposal.tag,
                      name: proposal.asset.name
                    })}
                    checked={selected.has(proposal.id)}
                    onCheckedChange={on => toggle(proposal.id, on)}
                  />
                )}
              </TableCell>
              <TableCell>
                <span className={styles.classification}>
                  {proposal.asset.has_thumbnail && (
                    <img
                      className={styles.thumbnail}
                      src={assetThumbnailUrl(workspace, proposal.asset.id)}
                      alt=""
                      loading="lazy"
                    />
                  )}
                  {proposal.asset.name}
                </span>
              </TableCell>
              <TableCell>
                {proposal.tag}
                {errors[proposal.id] && (
                  <div role="alert" className={styles.meta}>
                    {errors[proposal.id]}
                  </div>
                )}
              </TableCell>
              <TableCell className={styles.meta}>
                {t('ai.by', {
                  provider: providerLabel(proposal.provider),
                  model: proposal.model
                })}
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
