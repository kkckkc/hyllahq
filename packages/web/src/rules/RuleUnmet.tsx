import type { RulePreview } from '@hyllahq/api-types/rulesContract';
import { conditionWords } from '../criteria/criteriaWords';
import { useCriteriaNames } from '../criteria/useCriteriaNames';
import { t } from '../i18n/i18n';
import styles from './RulePreview.module.css';
import type { NewRuleInput } from './ruleDraft';
import { type Named, placeLabels } from './ruleScopes';

type Tried = RulePreview['records'][number];

/** Whether the rule is for the record, and else which of its conditions fail and where. */
export const RuleUnmet = ({
  record,
  filter,
  entityTypeId,
  locales,
  channels
}: {
  record: Tried;
  filter: NewRuleInput['record_filter'];
  entityTypeId: string;
  locales: readonly Named[];
  channels: readonly Named[];
}) => {
  const names = useCriteriaNames({ entity_type_id: entityTypeId, record_filter: filter });
  const { matches, unmet, name } = record;
  if (matches === null) return <p className={styles.muted}>{t('rules.recordUnknown', { name })}</p>;
  // Only a check, which is about what channels are sent, keeps from a record for no condition
  if (!matches && unmet.length === 0) {
    return <p className={styles.muted}>{t('rules.recordNotSent', { name })}</p>;
  }
  return (
    <>
      <p className={styles.muted}>
        {!matches
          ? t('rules.recordNoMatch', { name })
          : unmet.length === 0
            ? t('rules.recordMatches', { name })
            : t('rules.recordMatchesPartly', { name })}
      </p>
      {unmet.length > 0 && (
        <ul className={styles.reasons} aria-label={t('rules.recordUnmet')}>
          {unmet.map(({ condition, places }) => {
            const one = filter.conditions[condition];
            const where = places
              .map(place => placeLabels(place, locales, channels).join(' · '))
              .filter(place => place !== '')
              .join(', ');
            return (
              one && (
                <li key={condition}>
                  {where === ''
                    ? conditionWords(one, names)
                    : t('rules.recordUnmetIn', {
                        condition: conditionWords(one, names),
                        places: where
                      })}
                </li>
              )
            );
          })}
        </ul>
      )}
    </>
  );
};
