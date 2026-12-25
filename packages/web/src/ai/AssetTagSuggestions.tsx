import type { Asset } from '@hyllahq/api-types/assetsContract';
import { Button } from '@hyllahq/components/Button';
import { SparkleIcon } from '@hyllahq/components/icons';
import { useToast } from '@hyllahq/components/Toast';
import { useQuery } from '@tanstack/react-query';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './Ai.module.css';
import { assetTagProposalsQuery, aiStatusQuery, useReviewTags, useSuggestTags } from './aiQueries';

/** The tags AI proposes for an image, to accept or reject. */
export const AssetTagSuggestions = ({ asset }: { asset: Asset }) => {
  const workspace = useWorkspaceId();
  const toasts = useToast();
  const open = useQuery(assetTagProposalsQuery(workspace, asset.id));
  const review = useReviewTags();
  const proposals = open.data?.items ?? [];
  if (asset.kind !== 'image') return null;

  const failed = (title: string) => (error: unknown) =>
    toasts.add({ title, description: errorMessage(error), type: 'danger' });

  const decide = (ids: string[], decision: 'accept' | 'reject') =>
    review.mutate(
      { ids, decision },
      {
        onSuccess: ({ results }) => {
          const failure = results.find(result => result.status === 'failed');
          if (failure) {
            toasts.add({
              title: t('ai.couldNotReview'),
              description: failure.error ?? '',
              type: 'danger'
            });
          }
        },
        onError: failed(t('ai.couldNotReview'))
      }
    );
  const reviewable = proposals.filter(proposal => proposal.can_review);

  return (
    <>
      {proposals.length > 0 && (
        <>
          <ul className={styles.tagProposals} aria-label={t('ai.suggestedTags')}>
            {proposals.map(proposal => (
              <li key={proposal.id} className={styles.tagProposal}>
                <span className={styles.value}>{proposal.tag}</span>
                {proposal.can_review && (
                  <>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={review.isPending}
                      aria-label={t('ai.acceptTag', { tag: proposal.tag })}
                      onClick={() => decide([proposal.id], 'accept')}
                    >
                      {t('ai.accept')}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      tone="neutral"
                      disabled={review.isPending}
                      aria-label={t('ai.rejectTag', { tag: proposal.tag })}
                      onClick={() => decide([proposal.id], 'reject')}
                    >
                      {t('ai.reject')}
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ul>
          {reviewable.length > 1 && (
            <Button
              size="sm"
              variant="ghost"
              tone="neutral"
              className={styles.rejectAll}
              disabled={review.isPending}
              onClick={() =>
                decide(
                  reviewable.map(proposal => proposal.id),
                  'reject'
                )
              }
            >
              {t('common.close')}
            </Button>
          )}
        </>
      )}
    </>
  );
};

/** Asks AI for tags for an image, which then wait to be accepted or rejected. */
export const SuggestTagsButton = ({ asset, canEdit }: { asset: Asset; canEdit: boolean }) => {
  const workspace = useWorkspaceId();
  const toasts = useToast();
  const status = useQuery(aiStatusQuery(workspace));
  const suggest = useSuggestTags();
  const available = (status.data?.providers ?? []).some(provider => provider.extracts);
  if (asset.kind !== 'image' || !canEdit || !available) return null;
  return (
    <Button
      size="sm"
      tone="neutral"
      disabled={suggest.isPending}
      aria-label={t('ai.suggestTags')}
      title={suggest.isPending ? t('ai.suggesting') : t('ai.suggestTags')}
      onClick={() =>
        suggest.mutate(asset.id, {
          onSuccess: ({ items }) => {
            if (items.length === 0) toasts.add({ title: t('ai.noNewTags') });
          },
          onError: error =>
            toasts.add({
              title: t('ai.couldNotSuggestTags'),
              description: errorMessage(error),
              type: 'danger'
            })
        })
      }
    >
      <SparkleIcon />
    </Button>
  );
};
