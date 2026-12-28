import { type EntityStatus, entityStatuses } from '@hyllahq/api-types/recordBasics';
import type { ReactNode } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { shownIdentifier } from '../catalog/shownIdentifier';
import { statusLabel } from '../catalog/statusLabel';
import { format, t } from '../i18n/i18n';
import { type CategoryException, exceptionIds, exceptionsOf } from './CategoryExceptions';
import styles from './CategoryDialog.module.css';
import type { RuleDraft } from './ruleDraft';
import { useRulePreview } from './useRulePreview';

/** What is found of the records the criteria match now: how many, by status, and some of them. */
export const RuleMatches = ({
  draft,
  exceptions = []
}: {
  draft: RuleDraft;
  /** The records that are always or never in the category, when they are chosen with the rules */
  exceptions?: readonly CategoryException[];
}) => {
  const { preview, words } = useRulePreview(draft, exceptionsOf(exceptions));
  if (preview.error) return <p role="alert">{errorMessage(preview.error)}</p>;
  if (!preview.data) return <p className={styles.muted}>{t('common.loading')}</p>;
  const {
    total,
    pinned_extra: pinned,
    excluded_matches: excluded,
    status_counts: counts,
    sample
  } = preview.data;
  const holds = total + pinned - excluded;
  const keptOut = new Set(exceptionIds(exceptions, 'exclude'));
  return (
    <>
      <div>
        <div className={styles.count}>
          <span className={styles.number}>{format().number(holds)}</span>
          <span role="status">
            {exceptions.length > 0
              ? t('categories.wouldHold', { count: holds })
              : t('categories.matchesNow', { count: total })}
          </span>
        </div>
        {exceptions.length > 0 && (
          <p className={styles.muted}>
            {[
              t('categories.matchRules', { count: total }),
              t('categories.addedByException', { count: pinned }),
              t('categories.keptOutByException', { count: excluded })
            ].join(' · ')}
          </p>
        )}
      </div>
      <MatchedRecords counts={counts} total={total} sample={sample} keptOut={keptOut}>
        <p className={styles.muted}>{t('categories.matchesOn', { criteria: words.join(' · ') })}</p>
      </MatchedRecords>
      <div className={styles.notes}>
        {counts.draft > 0 && <p>{t('categories.matchesDrafts', { count: counts.draft })}</p>}
        <p className={styles.muted}>{t('categories.membershipUpdates')}</p>
      </div>
    </>
  );
};

/** The records that conditions match: how many have each status, and the first of them. */
export const MatchedRecords = ({
  counts,
  total,
  sample,
  keptOut,
  children
}: {
  counts: Record<EntityStatus, number>;
  total: number;
  sample: readonly {
    id: string;
    title: string | null;
    identifier?: string | undefined;
    family_label: string;
  }[];
  /** Those that are left out whatever the conditions say */
  keptOut: ReadonlySet<string>;
  /** The conditions in words */
  children: ReactNode;
}) => {
  const statuses = entityStatuses.filter(status => counts[status] > 0);
  return (
    <>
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
      {children}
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
                    {keptOut.has(item.id) && <span>{t('categories.neverInclude')}</span>}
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
    </>
  );
};
