import { Button } from '@hyllahq/components/Button';
import { SparkleIcon } from '@hyllahq/components/icons';
import { t } from '../i18n/i18n';
import styles from './AltSuggestion.module.css';

/** Asks AI for the alt text of an image in a locale. */
export const SuggestAltButton = ({
  name,
  locale,
  size,
  pending,
  onSuggest
}: {
  /** File name of the image */
  name: string;
  locale: string;
  size: 'sm' | 'md';
  pending: boolean;
  onSuggest: () => void;
}) => (
  <Button
    size={size}
    tone="neutral"
    disabled={pending}
    aria-label={t('assets.suggestAltTextFor', { locale, name })}
    title={t('ai.suggest')}
    onClick={onSuggest}
  >
    <SparkleIcon />
  </Button>
);

/** Alt text AI proposes for an image in a locale, to accept or reject. */
export const AltProposal = ({
  name,
  locale,
  proposal,
  pending,
  onDecide
}: {
  /** File name of the image */
  name: string;
  locale: string;
  proposal: { text: string; can_review: boolean };
  pending: boolean;
  onDecide: (decision: 'accept' | 'reject') => void;
}) => (
  <div className={styles.proposal} data-testid="alt-proposal">
    <span className={styles.proposalText}>{proposal.text}</span>
    {proposal.can_review && (
      <div className={styles.proposalActions}>
        {(['accept', 'reject'] as const).map(decision => (
          <Button
            key={decision}
            size="sm"
            variant="ghost"
            tone={decision === 'reject' ? 'neutral' : undefined}
            disabled={pending}
            aria-label={t(
              decision === 'accept' ? 'assets.acceptAltTextFor' : 'assets.rejectAltTextFor',
              { locale, name }
            )}
            onClick={() => onDecide(decision)}
          >
            {t(decision === 'accept' ? 'ai.accept' : 'ai.reject')}
          </Button>
        ))}
      </div>
    )}
  </div>
);
