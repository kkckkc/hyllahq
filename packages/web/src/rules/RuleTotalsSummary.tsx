import { Button } from '@hyllahq/components/Button';
import { errorMessage } from '../attributes/attributeQueries';
import { useRuleNames } from '../catalog/ValueProvenancePopover';
import { sourceLabel } from '../catalog/valueProvenance';
import { format, t } from '../i18n/i18n';
import styles from './RulePreview.module.css';
import { skipLabel } from './skipLabels';
import type { TotalsState } from './useRuleTotals';

/** What the rule would do to all records, as far as it is counted. */
export const RuleTotalsSummary = ({
  status,
  sum,
  error,
  isCheck,
  onCancel
}: TotalsState & { isCheck: boolean; onCancel: () => void }) => {
  const ruleNames = useRuleNames();
  if (status === 'idle') return null;
  const number = (value: number) => format().number(value);
  const progress = { done: sum?.done ?? 0, total: sum?.total ?? 0 };
  return (
    <section className={styles.totals} aria-label={t('rules.totals')}>
      <div className={styles.header}>
        <h3 className={styles.subheading}>{t('rules.totals')}</h3>
        {status === 'running' && (
          <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
            {t('rules.totalsCancel')}
          </Button>
        )}
      </div>
      {status === 'running' && (
        <progress
          className={styles.bar}
          aria-label={t('rules.totalsRunning')}
          {...(progress.total > 0 ? { value: progress.done, max: progress.total } : {})}
        />
      )}
      {/* Not the counts, which would be read out again and again */}
      <p className={styles.muted} role="status">
        {status === 'running' && t('rules.totalsRunning')}
        {status === 'done' && t('rules.totalsDone', { total: progress.total })}
        {(status === 'cancelled' || status === 'failed') && t('rules.totalsPartial', progress)}
      </p>
      {status === 'failed' && (
        <p className={styles.error} role="alert">
          {errorMessage(error)}
        </p>
      )}
      {sum && (
        <>
          <dl className={styles.counts}>
            {(isCheck
              ? ([
                  [t('rules.totalsMatched'), sum.matched],
                  [t('rules.totalsFailing'), sum.failing],
                  [t('rules.totalsFailingLive'), sum.failing_live]
                ] as const)
              : ([
                  [t('rules.totalsMatched'), sum.matched],
                  [t('rules.totalsSet'), sum.set],
                  [t('rules.totalsRemoved'), sum.removed],
                  [t('rules.totalsErrors'), sum.errors],
                  [t('rules.totalsSkipped'), sum.skipped.reduce((all, { count }) => all + count, 0)]
                ] as const)
            ).map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{number(value)}</dd>
              </div>
            ))}
          </dl>
          {sum.skipped.length > 0 && (
            <ul className={styles.reasons} aria-label={t('rules.totalsSkippedWhy')}>
              {sum.skipped.map(({ reason, source, count }) => (
                <li key={`${reason}|${source}`}>
                  {t('rules.totalsSkippedBy', {
                    number: count,
                    reason: [skipLabel(reason), source && sourceLabel(source, ruleNames)]
                      .filter(Boolean)
                      .join(' · ')
                  })}
                </li>
              ))}
            </ul>
          )}
          {sum.restricted && <p className={styles.muted}>{t('rules.previewRestricted')}</p>}
        </>
      )}
    </section>
  );
};
