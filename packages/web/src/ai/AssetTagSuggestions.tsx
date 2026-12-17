import type { Asset } from '@hyllahq/api-types/assetsContract';
import { Button } from '@hyllahq/components/Button';
import { useToast } from '@hyllahq/components/Toast';
import { useQuery } from '@tanstack/react-query';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './Ai.module.css';
import { assetTagProposalsQuery, aiStatusQuery, useReviewTags, useSuggestTags } from './aiQueries';

/** The tags AI proposes for an image, and the way to ask for them. */
export const AssetTagSuggestions = ({ asset, canEdit }: { asset: Asset; canEdit: boolean }) => {
  const workspace = useWorkspaceId();
  const toasts = useToast();
  const status = useQuery(aiStatusQuery(workspace));
  const open = useQuery(assetTagProposalsQuery(workspace, asset.id));
  const suggest = useSuggestTags();
  const review = useReviewTags();
  const available = (status.data?.providers ?? []).some(provider => provider.extracts);
  const proposals = open.data?.items ?? [];
  if (asset.kind !== 'image') return null;

  const failed = (title: string) => (error: unknown) =>
    toasts.add({ title, description: errorMessage(error), type: 'danger' });

  const decide = (id: string, decision: 'accept' | 'reject') =>
    review.mutate(
      { ids: [id], decision },
      {
        onSuccess: ({ results }) => {
          const [result] = results;
          if (result?.status === 'failed') {
            toasts.add({
              title: t('ai.couldNotReview'),
              description: result.error ?? '',
              type: 'danger'
            });
          }
        },
        onError: failed(t('ai.couldNotReview'))
      }
    );

  return (
    <>
      {proposals.length > 0 && (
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
                    onClick={() => decide(proposal.id, 'accept')}
                  >
                    {t('ai.accept')}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    tone="neutral"
                    disabled={review.isPending}
                    aria-label={t('ai.rejectTag', { tag: proposal.tag })}
                    onClick={() => decide(proposal.id, 'reject')}
                  >
                    {t('ai.reject')}
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && available && (
        <div className={styles.actions}>
          <Button
            size="sm"
            variant="ghost"
            tone="neutral"
            disabled={suggest.isPending}
            onClick={() =>
              suggest.mutate(asset.id, {
                onSuccess: ({ items }) => {
                  if (items.length === 0) toasts.add({ title: t('ai.noNewTags') });
                },
                onError: failed(t('ai.couldNotSuggestTags'))
              })
            }
          >
            {suggest.isPending ? t('ai.suggesting') : t('ai.suggestTags')}
          </Button>
        </div>
      )}
    </>
  );
};
