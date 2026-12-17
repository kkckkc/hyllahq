import {
  AI_CONFIDENCE_THRESHOLDS,
  AI_REVIEW_MAX,
  type AiClassification
} from '@hyllahq/api-types/aiContract';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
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
import { kindLabel, providerLabel, targetText } from './aiFormat';
import { classificationQueueQuery, useReviewClassifications } from './aiQueries';
import { ConfidenceBadge } from './ConfidenceBadge';
import { ModelInput } from './ModelInput';

const MINIMUMS = ['any', 'medium', 'high'] as const;
type Minimum = (typeof MINIMUMS)[number];

const minimumLabel = (minimum: Minimum) =>
  minimum === 'high'
    ? t('ai.highOnly')
    : minimum === 'medium'
      ? t('ai.mediumOrHigher')
      : t('ai.anyConfidence');

/** What the record has now, beside what is proposed. */
const currentText = (classification: AiClassification) =>
  classification.kind === 'family'
    ? (classification.current.family?.label ?? t('common.noValue'))
    : classification.current.in_category
      ? t('ai.alreadyInCategory')
      : '';

/**
 * Every open category and family AI proposes that the user may see, to accept or reject many at
 * once. It can be narrowed to the more confident ones, which can then all be selected.
 */
export const AiClassificationQueue = () => {
  const workspace = useWorkspaceId();
  const toasts = useToast();
  const [minimum, setMinimum] = useState<Minimum>('any');
  const queue = useInfiniteQuery(
    classificationQueueQuery(
      workspace,
      minimum === 'any' ? undefined : AI_CONFIDENCE_THRESHOLDS[minimum]
    )
  );
  const review = useReviewClassifications();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  /** Why the last review of each proposal failed */
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});

  const items = queue.data?.pages.flatMap(page => page.items) ?? [];
  const reviewable = items.filter(item => item.can_review);
  const chosen = reviewable.filter(item => selected.has(item.id)).slice(0, AI_REVIEW_MAX);

  const decide = (decision: 'accept' | 'reject', which: AiClassification[]) =>
    review.mutate(
      {
        ids: which.map(item => item.id),
        decision,
        // Only what is shown as changed is overwritten; a change not yet seen is refused
        overwrite_stale: which.every(item => item.stale)
      },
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
  const selectAll = (on: boolean) =>
    setSelected(new Set(on ? reviewable.slice(0, AI_REVIEW_MAX).map(item => item.id) : []));

  return (
    <>
      <div className={styles.toolbar}>
        <Select
          items={MINIMUMS.map(value => ({ value, label: minimumLabel(value) }))}
          value={minimum}
          onValueChange={value => {
            setMinimum(value as Minimum);
            setSelected(new Set());
          }}
        >
          <SelectTrigger aria-label={t('ai.minimumConfidence')} size="sm" />
          <SelectContent>
            {MINIMUMS.map(value => (
              <SelectItem key={value} value={value}>
                {minimumLabel(value)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          size="sm"
          variant="outline"
          tone="neutral"
          disabled={reviewable.length === 0}
          onClick={() => selectAll(true)}
        >
          {t('ai.selectAllShown')}
        </Button>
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
      {queue.error && <p role="alert">{errorMessage(queue.error)}</p>}
      {queue.data && items.length === 0 && (
        <p className={styles.muted}>{t('ai.nothingToClassify')}</p>
      )}
      {items.length > 0 && (
        <Table aria-label={t('ai.classifications')}>
          <TableHeader>
            <TableRow>
              <TableHead>
                <Checkbox
                  aria-label={t('ai.selectAll')}
                  checked={reviewable.length > 0 && chosen.length === reviewable.length}
                  indeterminate={chosen.length > 0 && chosen.length < reviewable.length}
                  onCheckedChange={selectAll}
                />
              </TableHead>
              <TableHead>{t('ai.record')}</TableHead>
              <TableHead>{t('ai.kind')}</TableHead>
              <TableHead>{t('ai.current')}</TableHead>
              <TableHead>{t('ai.suggested')}</TableHead>
              <TableHead>{t('ai.confidenceColumn')}</TableHead>
              <TableHead>{t('ai.from')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map(item => (
              <TableRow key={item.id}>
                <TableCell>
                  {item.can_review && (
                    <Checkbox
                      aria-label={t('ai.selectClassification', {
                        target: targetText(item),
                        record: item.entity.title
                      })}
                      checked={selected.has(item.id)}
                      onCheckedChange={on => toggle(item.id, on)}
                    />
                  )}
                </TableCell>
                <TableCell>
                  <Link
                    to="/$workspace/catalog/$entityTypeId/$entityId"
                    params={{
                      workspace,
                      entityTypeId: item.entity.entity_type_id,
                      entityId: item.entity.id
                    }}
                  >
                    {item.entity.title}
                  </Link>
                </TableCell>
                <TableCell>{kindLabel(item.kind)}</TableCell>
                <TableCell className={styles.value}>
                  {currentText(item)}
                  {item.stale && <div className={styles.meta}>{t('ai.familyChangedSince')}</div>}
                </TableCell>
                <TableCell className={styles.value}>
                  {targetText(item)}
                  {item.reason && <div className={styles.meta}>{item.reason}</div>}
                  {errors[item.id] && (
                    <div role="alert" className={styles.meta}>
                      {errors[item.id]}
                    </div>
                  )}
                </TableCell>
                <TableCell>
                  <ConfidenceBadge level={item.confidence_level} score={item.confidence} />
                </TableCell>
                <TableCell>
                  <div className={styles.meta}>
                    {t('ai.by', { provider: providerLabel(item.provider), model: item.model })}
                  </div>
                  <ModelInput input={item.input} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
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
