import type { AiClassification } from '@hyllahq/api-types/aiContract';
import { Button } from '@hyllahq/components/Button';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@hyllahq/components/Popover';
import { useToast } from '@hyllahq/components/Toast';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { ClassificationSection } from '../catalog/ClassificationSection';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './Ai.module.css';
import { kindLabel, providerLabel, targetText } from './aiFormat';
import { recordClassificationsQuery, useClassify, useReviewClassifications } from './aiQueries';
import { ClassifyFields, useClassifyDraft } from './ClassifyFields';
import { ConfidenceBadge } from './ConfidenceBadge';
import { ModelInput } from './ModelInput';

const SparkIcon = () => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" />
    <path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" />
  </svg>
);

const ClassificationItem = ({ classification }: { classification: AiClassification }) => {
  const toasts = useToast();
  const review = useReviewClassifications();

  const decide = (decision: 'accept' | 'reject') => {
    const failed = (description: string) =>
      toasts.add({ title: t('ai.couldNotReview'), description, type: 'danger' });
    review.mutate(
      { ids: [classification.id], decision, overwrite_stale: classification.stale },
      {
        onSuccess: ({ results }) => {
          const [result] = results;
          if (result?.status === 'failed') failed(result.error ?? '');
          else toasts.add({ title: t(decision === 'accept' ? 'ai.accepted' : 'ai.rejected') });
        },
        onError: error => failed(errorMessage(error))
      }
    );
  };

  return (
    <section
      className={styles.proposal}
      aria-label={t('ai.classificationFor', {
        kind: kindLabel(classification.kind),
        target: targetText(classification)
      })}
    >
      <span className={styles.classification}>
        <span className={styles.meta}>{kindLabel(classification.kind)}</span>
        <span className={styles.target}>{targetText(classification)}</span>
        <ConfidenceBadge
          level={classification.confidence_level}
          score={classification.confidence}
        />
      </span>
      {classification.reason && <span className={styles.value}>{classification.reason}</span>}
      {classification.kind === 'family' && classification.current.family && (
        <span className={styles.meta}>
          {t('ai.familyNow', { family: classification.current.family.label })}
        </span>
      )}
      {classification.stale && <span className={styles.meta}>{t('ai.familyChangedSince')}</span>}
      {classification.current.in_category && (
        <span className={styles.meta}>{t('ai.alreadyInCategory')}</span>
      )}
      <span className={styles.meta}>
        {t('ai.by', {
          provider: providerLabel(classification.provider),
          model: classification.model
        })}
      </span>
      <ModelInput input={classification.input} />
      {classification.can_review && (
        <div className={styles.actions}>
          <Button size="sm" disabled={review.isPending} onClick={() => decide('accept')}>
            {classification.stale ? t('ai.acceptAnyway') : t('ai.accept')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            tone="neutral"
            disabled={review.isPending}
            onClick={() => decide('reject')}
          >
            {t('ai.reject')}
          </Button>
        </div>
      )}
    </section>
  );
};

/**
 * The categories and family AI suggests for a record, and the way to ask for them. Shown on the
 * Classification tab of a record without a parent.
 */
export const AiClassificationSuggestions = ({
  entityId,
  canEdit,
  canBeCategorized
}: {
  entityId: string;
  canEdit: boolean;
  canBeCategorized: boolean;
}) => {
  const workspace = useWorkspaceId();
  const toasts = useToast();
  const open = useQuery(recordClassificationsQuery(workspace, entityId));
  const draft = useClassifyDraft(canBeCategorized);
  const classify = useClassify();
  const [asking, setAsking] = useState(false);

  const items = open.data?.items ?? [];
  const canAsk = canEdit && draft.available;
  if (!canAsk && items.length === 0) return null;

  const ask = () => {
    if (!draft.options) return;
    classify.mutate(
      { id: entityId, ...draft.options },
      {
        onSuccess: ({ items: found }) => {
          setAsking(false);
          if (found.length === 0) toasts.add({ title: t('ai.nothingNewToSuggest') });
        },
        onError: error =>
          toasts.add({
            title: t('ai.couldNotClassify'),
            description: errorMessage(error),
            type: 'danger'
          })
      }
    );
  };

  return (
    <ClassificationSection
      id="ai-classification-heading"
      icon={<SparkIcon />}
      title={t('ai.classification')}
      count={t('ai.classificationCount', { count: items.length })}
      actions={
        canAsk && (
          <Popover open={asking} onOpenChange={setAsking}>
            <PopoverTrigger render={<Button variant="outline" tone="neutral" size="sm" />}>
              {t('ai.suggestClassification')}
            </PopoverTrigger>
            <PopoverContent align="end">
              <div className={styles.popover}>
                <PopoverTitle>{t('ai.classifyTitle')}</PopoverTitle>
                <ClassifyFields draft={draft} />
                <div className={styles.actions}>
                  <Button size="sm" disabled={!draft.options || classify.isPending} onClick={ask}>
                    {classify.isPending ? t('ai.classifying') : t('ai.suggest')}
                  </Button>
                </div>
              </div>
            </PopoverContent>
          </Popover>
        )
      }
    >
      {open.error && <p role="alert">{errorMessage(open.error)}</p>}
      {items.map(classification => (
        <ClassificationItem key={classification.id} classification={classification} />
      ))}
    </ClassificationSection>
  );
};
