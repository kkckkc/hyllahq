import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { format, t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './Home.module.css';
import { type AttentionCard, attentionCards } from './homeFormat';
import { homeAttentionQuery } from './homeQueries';

/** What waits for the user, each count opening the items. */
export const AttentionCards = () => {
  const workspace = useWorkspaceId();
  const attention = useQuery(homeAttentionQuery(workspace));
  if (!attention.data) return null;
  const { data } = attention;
  const cards = attentionCards(data);

  const card = ({ key, count, tone }: AttentionCard): ReactNode => {
    const body = (label: string, detail: string) => (
      <>
        <span className={styles.cardLabel}>
          <span className={styles.dot} data-tone={tone} aria-hidden="true" />
          {label}
        </span>
        <span className={styles.cardCount}>{format().number(count)}</span>
        <span className={styles.muted}>{detail}</span>
      </>
    );
    switch (key) {
      case 'reviews':
        return (
          <Link
            key={key}
            className={styles.card}
            data-tone={tone}
            to="/$workspace/changes"
            params={{ workspace }}
            search={{
              view:
                data.change_requests > 0
                  ? 'awaiting'
                  : data.ai_proposals > 0
                    ? 'suggestions'
                    : data.ai_classifications > 0
                      ? 'classifications'
                      : 'tags'
            }}
          >
            {body(
              t('home.reviews'),
              t('home.reviewsDetail', {
                requests: data.change_requests,
                suggestions: data.ai_proposals + data.ai_classifications + data.ai_tags
              })
            )}
          </Link>
        );
      case 'conflicts':
        return (
          <Link
            key={key}
            className={styles.card}
            data-tone={tone}
            to="/$workspace/conflicts"
            params={{ workspace }}
          >
            {body(t('home.conflicts'), t('home.conflictsDetail'))}
          </Link>
        );
      case 'rejections':
        return (
          <Link
            key={key}
            className={styles.card}
            data-tone={tone}
            to="/$workspace/channels"
            params={{ workspace }}
          >
            {body(t('home.rejections'), t('home.rejectionsDetail'))}
          </Link>
        );
      case 'licences':
        return (
          <Link
            key={key}
            className={styles.card}
            data-tone={tone}
            to="/$workspace/assets"
            params={{ workspace }}
            search={{ rights: 'expiring' }}
          >
            {body(t('home.licences'), t('home.licencesDetail'))}
          </Link>
        );
    }
  };

  return (
    <section aria-labelledby="needs-you-heading" className={styles.section}>
      <h2 id="needs-you-heading" className={styles.title}>
        {t('home.needsYou')}
      </h2>
      {cards.length === 0 ? (
        <p className={styles.muted}>{t('home.nothingNeedsYou')}</p>
      ) : (
        <div className={styles.cards}>{cards.map(card)}</div>
      )}
    </section>
  );
};
