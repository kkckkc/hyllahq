import { type ContentScope, scopeId } from '../catalog/contentScope';
import type { AiProposal } from '@hyllahq/api-types/aiContract';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { Button } from '@hyllahq/components/Button';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@hyllahq/components/Popover';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useToast } from '@hyllahq/components/Toast';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './Ai.module.css';
import { providerLabel, shownValue } from './aiFormat';
import {
  aiStatusQuery,
  recordProposalsQuery,
  useReviewProposals,
  useSuggestValue
} from './aiQueries';
import { ModelInput } from './ModelInput';
import { SourceNote } from './SourceNote';

const ProposalItem = ({
  proposal,
  disabled
}: {
  proposal: AiProposal;
  /** There is an unsaved edit, which accepting would be at odds with */
  disabled: boolean;
}) => {
  const toasts = useToast();
  const review = useReviewProposals();

  const decide = (decision: 'accept' | 'reject') => {
    const failed = (description: string) =>
      toasts.add({ title: t('ai.couldNotReview'), description, type: 'danger' });
    review.mutate(
      { ids: [proposal.id], decision, overwrite_stale: proposal.stale },
      {
        onSuccess: ({ results }) => {
          const [result] = results;
          if (result?.status === 'failed') failed(result.error ?? '');
          else if (result?.status === 'proposed') toasts.add({ title: t('ai.sentForApproval') });
          else toasts.add({ title: t(decision === 'accept' ? 'ai.accepted' : 'ai.rejected') });
        },
        onError: error => failed(errorMessage(error))
      }
    );
  };

  return (
    <section
      className={styles.proposal}
      aria-label={t('ai.suggestionFor', { attribute: proposal.attribute.label })}
    >
      <span className={styles.meta}>
        {t('ai.by', { provider: providerLabel(proposal.provider), model: proposal.model })}
      </span>
      <span className={styles.value}>{shownValue(proposal.value, proposal.attribute.type)}</span>
      <span className={styles.meta}>
        {t('ai.replaces', { value: shownValue(proposal.current_value, proposal.attribute.type) })}
      </span>
      {proposal.stale && <span className={styles.meta}>{t('ai.changedSince')}</span>}
      {proposal.source && <SourceNote source={proposal.source} />}
      <ModelInput input={proposal.input} />
      {proposal.can_review && (
        <div className={styles.actions}>
          <Button
            size="sm"
            disabled={disabled || review.isPending}
            onClick={() => decide('accept')}
          >
            {proposal.must_propose
              ? t('ai.propose')
              : proposal.stale
                ? t('ai.acceptAnyway')
                : t('ai.accept')}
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
 * What AI providers propose for one attribute at one locale and scope, under its field, and the
 * way to ask for it.
 */
export const AiFieldSuggestions = ({
  entityId,
  attribute,
  locale,
  scope,
  canSuggest,
  hasEdit
}: {
  entityId: string;
  attribute: Attribute;
  /** Of the value edited here; `*` when the attribute does not vary by it */
  locale: string;
  scope: ContentScope;
  canSuggest: boolean;
  hasEdit: boolean;
}) => {
  const workspace = useWorkspaceId();
  const toasts = useToast();
  const status = useQuery(aiStatusQuery(workspace));
  const open = useQuery(recordProposalsQuery(workspace, entityId));
  const suggest = useSuggestValue();
  const [asking, setAsking] = useState(false);
  const [instructions, setInstructions] = useState('');
  const [chosen, setChosen] = useState<string | null>(null);

  const providers = (status.data?.providers ?? []).filter(
    provider => provider.types === null || provider.types.includes(attribute.type)
  );
  const provider = providers.find(candidate => candidate.code === chosen) ?? providers[0];
  const proposals = (open.data?.items ?? []).filter(
    proposal =>
      proposal.attribute.id === attribute.id &&
      proposal.locale === locale &&
      scopeId(proposal) === scopeId(scope)
  );

  const ask = () => {
    if (!provider) return;
    suggest.mutate(
      {
        id: entityId,
        attribute_id: attribute.id,
        locale,
        catalog: scope.catalog,
        channel: scope.channel,
        provider: provider.code,
        ...(instructions.trim() === '' ? {} : { instructions: instructions.trim() })
      },
      {
        onSuccess: () => setAsking(false),
        onError: error =>
          toasts.add({
            title: t('ai.couldNotSuggest'),
            description: errorMessage(error),
            type: 'danger'
          })
      }
    );
  };

  return (
    <>
      {proposals.map(proposal => (
        <ProposalItem key={proposal.id} proposal={proposal} disabled={hasEdit} />
      ))}
      {canSuggest && provider && !hasEdit && (
        <div className={styles.actions}>
          <Popover open={asking} onOpenChange={setAsking}>
            <PopoverTrigger
              render={<Button variant="ghost" tone="neutral" size="sm" />}
              aria-label={t('ai.suggestAValueFor', { attribute: attribute.label })}
            >
              {t('ai.suggest')}
            </PopoverTrigger>
            <PopoverContent align="start">
              <div className={styles.popover}>
                <PopoverTitle>
                  {t('ai.suggestAValueFor', { attribute: attribute.label })}
                </PopoverTitle>
                {providers.length > 1 && (
                  <Select
                    items={providers.map(item => ({
                      value: item.code,
                      label: providerLabel(item.code, item.label)
                    }))}
                    value={provider.code}
                    onValueChange={value => setChosen(value as string)}
                  >
                    <SelectTrigger aria-label={t('ai.provider')} size="sm" />
                    <SelectContent>
                      {providers.map(item => (
                        <SelectItem key={item.code} value={item.code}>
                          {providerLabel(item.code, item.label)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                <textarea
                  className={styles.textarea}
                  aria-label={t('ai.instructions')}
                  placeholder={t('ai.instructions')}
                  maxLength={2000}
                  value={instructions}
                  onChange={event => setInstructions(event.target.value)}
                />
                {suggest.isPending && suggest.partial !== '' && (
                  <p role="status" aria-live="polite">
                    {suggest.partial}
                  </p>
                )}
                <div className={styles.actions}>
                  <Button size="sm" disabled={suggest.isPending} onClick={ask}>
                    {suggest.isPending ? t('ai.suggesting') : t('ai.suggest')}
                  </Button>
                </div>
              </div>
            </PopoverContent>
          </Popover>
        </div>
      )}
    </>
  );
};
