import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { Rule } from '@hyllahq/api-types/rulesContract';
import { formatStoredValue, referencedIds } from '../attributeTypes/formatStoredValue';
import { useRecordNames } from '../attributeTypes/useRecordNames';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './RulesPage.module.css';

/** The conditions of a rule in words, on one line. */
export const ConditionSummary = ({
  rule,
  attributes
}: {
  rule: Rule;
  attributes: readonly Attribute[];
}) => {
  const attributeOf = (id: string) => attributes.find(attribute => attribute.id === id);
  const ids = rule.conditions.map(condition =>
    referencedIds(
      condition.operator === 'equals' ? condition.value : undefined,
      attributeOf(condition.attribute_id)
    )
  );
  const resolve = useRecordNames(useWorkspaceId(), {
    entity: ids.flatMap(found => found.entity),
    asset: ids.flatMap(found => found.asset)
  });
  const words = rule.conditions.map(condition => {
    const found = attributeOf(condition.attribute_id);
    const attribute = found?.label ?? condition.attribute_id;
    if (condition.operator === 'is_empty') return t('rules.summaryIsEmpty', { attribute });
    if (condition.operator === 'is_not_empty') return t('rules.summaryIsNotEmpty', { attribute });
    return t('rules.summaryEquals', {
      attribute,
      value: formatStoredValue(condition.value, found, resolve)
    });
  });
  return <span className={styles.conditions}>{words.join(' · ')}</span>;
};
