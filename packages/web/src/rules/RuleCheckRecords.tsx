import type { RulePreview } from '@hyllahq/api-types/rulesContract';
import { conditionWords } from '../criteria/criteriaWords';
import { useCriteriaNames } from '../criteria/useCriteriaNames';
import { t } from '../i18n/i18n';
import type { NewRuleInput } from './ruleDraft';
import styles from './RulePreview.module.css';
import { type Named, placeLabels } from './ruleScopes';

/** The records that fail a check: where, what does not hold, and whether they are live there. */
export const RuleCheckRecords = ({
  records,
  requirement,
  entityTypeId,
  locales,
  channels
}: {
  records: readonly RulePreview['records'][number][];
  requirement: NewRuleInput['record_filter'];
  entityTypeId: string;
  locales: readonly Named[];
  channels: readonly Named[];
}) => {
  const names = useCriteriaNames({ entity_type_id: entityTypeId, record_filter: requirement });
  const unmetOf = (conditions: readonly number[]) =>
    conditions
      .flatMap(index => requirement.conditions[index] ?? [])
      .map(condition => conditionWords(condition, names))
      .join(', ');
  return (
    <div className={styles.frame}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">{t('rules.checkFailsIn')}</th>
            <th scope="col">{t('rules.checkUnmet')}</th>
            <th scope="col">{t('rules.checkLive')}</th>
          </tr>
        </thead>
        {records.map(({ entity_id, name, failures }) => (
          <tbody key={entity_id}>
            <tr>
              <th scope="rowgroup" colSpan={3} className={styles.record}>
                {name}
              </th>
            </tr>
            {failures.map(({ conditions, live, ...place }) => (
              <tr key={`${place.locale}|${place.channel}`}>
                <td>{placeLabels(place, locales, channels, undefined).join(' · ')}</td>
                <td className={styles.error}>{unmetOf(conditions)}</td>
                <td>{live ? t('common.yes') : t('common.no')}</td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
};
