import { entityStatuses } from '@hyllahq/api-types/entitiesContract';
import { errorMessage } from '../attributes/attributeQueries';
import { shownIdentifier } from '../catalog/shownIdentifier';
import { statusLabel } from '../catalog/statusLabel';
import { format, t } from '../i18n/i18n';
import styles from './CategoryDialog.module.css';
import type { RuleDraft } from './ruleDraft';
import { useRulePreview } from './useRulePreview';

/** What is found of the records the criteria match now: how many, by status, and some of them. */
export const RuleMatches = ({
  draft,
  note
}: {
  draft: RuleDraft;
  /** How records come and go, and where to add one by hand */
  note: string;
}) => {
  const { preview, words } = useRulePreview(draft);
  if (preview.error) return <p role="alert">{errorMessage(preview.error)}</p>;
  if (!preview.data) return <p className={styles.muted}>{t('common.loading')}</p>;
  const { total, status_counts: counts, sample } = preview.data;
  const statuses = entityStatuses.filter(status => counts[status] > 0);
  return (
    <>
      <div>
        <div className={styles.count}>
          <span className={styles.number}>{format().number(total)}</span>
          <span role="status">{t('categories.matchesNow', { count: total })}</span>
        </div>
      </div>
      {statuses.length > 0 && (
        <ul className={styles.statuses} aria-label={t('common.status')}>
          {statuses.map(status => (
            <li key={status} className={styles.status}>
              <span className={styles.statusDot} data-status={status} aria-hidden="true" />
              {statusLabel(status)} <strong>{format().number(counts[status])}</strong>
            </li>
          ))}
        </ul>
      )}
      <p className={styles.muted}>{t('categories.matchesOn', { criteria: words.join(' · ') })}</p>
      {sample.length > 0 && (
        <section
          className={styles.sampleScroll}
          aria-label={t('categories.matchingRecords')}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: lets the keyboard scroll the list
          tabIndex={0}
        >
          <ul className={styles.sample}>
            {sample.map(item => {
              const name = item.title ?? item.id;
              const identifier = shownIdentifier(item, name);
              return (
                <li key={item.id}>
                  <span className={styles.record}>{name}</span>
                  <span className={styles.details}>
                    {identifier !== name && <span className={styles.mono}>{identifier}</span>}
                    <span className={styles.muted}>{item.family_label}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {total > sample.length && (
        <p className={styles.muted}>
          {t('categories.ruleMoreMatches', { count: total - sample.length })}
        </p>
      )}
      <div className={styles.notes}>
        {counts.draft > 0 && <p>{t('categories.matchesDrafts', { count: counts.draft })}</p>}
        <p className={styles.muted}>{note}</p>
      </div>
    </>
  );
};
