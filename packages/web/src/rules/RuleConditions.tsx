import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { MAX_RULE_CONDITIONS, type RuleConditionOperator } from '@hyllahq/api-types/rulesContract';
import { Button } from '@hyllahq/components/Button';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Fieldset, FieldsetLegend } from '@hyllahq/components/Fieldset';
import { TrashIcon } from '@hyllahq/components/icons';
import { ValueInput } from '../catalog/ValueInput';
import { t } from '../i18n/i18n';
import { Choice } from './Choice';
import styles from './RuleConditions.module.css';
import { type ConditionDraft, newCondition, operatorsFor, withAttribute } from './ruleDraft';

const operatorLabel = (operator: RuleConditionOperator) =>
  ({
    equals: t('rules.operatorEquals'),
    is_empty: t('rules.operatorIsEmpty'),
    is_not_empty: t('rules.operatorIsNotEmpty')
  })[operator];

/** What a record must have for the rule to apply, one row for each condition. */
export const RuleConditions = ({
  conditions,
  attributes,
  onChange
}: {
  conditions: ConditionDraft[];
  attributes: readonly Attribute[];
  onChange: (conditions: ConditionDraft[]) => void;
}) => {
  const choices = attributes
    .filter(attribute => !attribute.archived)
    .map(attribute => ({ value: attribute.id, label: attribute.label }));
  const replace = (next: ConditionDraft) =>
    onChange(conditions.map(condition => (condition.key === next.key ? next : condition)));

  return (
    <Fieldset>
      <FieldsetLegend>{t('rules.conditions')}</FieldsetLegend>
      <p className={styles.hint}>{t('rules.conditionsHint')}</p>
      {conditions.map((condition, index) => {
        const attribute = attributes.find(candidate => candidate.id === condition.attributeId);
        return (
          <div key={condition.key} className={styles.condition}>
            <Choice
              label={t('rules.conditionAttribute')}
              items={choices}
              value={condition.attributeId}
              onChange={id => {
                const chosen = attributes.find(candidate => candidate.id === id);
                if (chosen) replace(withAttribute(condition, chosen));
              }}
            />
            <Choice
              label={t('rules.conditionOperator')}
              items={operatorsFor(attribute).map(operator => ({
                value: operator,
                label: operatorLabel(operator)
              }))}
              value={condition.operator}
              onChange={operator =>
                replace({ ...condition, operator: operator as RuleConditionOperator })
              }
            />
            <Button
              type="button"
              variant="ghost"
              tone="neutral"
              aria-label={t('rules.removeCondition', { number: index + 1 })}
              onClick={() => onChange(conditions.filter(other => other.key !== condition.key))}
            >
              <TrashIcon />
            </Button>
            {condition.operator === 'equals' && attribute && condition.value && (
              <Field className={styles.value}>
                <FieldLabel>{t('rules.conditionValue')}</FieldLabel>
                <ValueInput
                  key={attribute.id}
                  attribute={attribute}
                  draft={condition.value}
                  disabled={false}
                  onChange={value => replace({ ...condition, value })}
                />
              </Field>
            )}
          </div>
        );
      })}
      {conditions.length < MAX_RULE_CONDITIONS && (
        <Button
          type="button"
          variant="outline"
          className={styles.add}
          onClick={() => onChange([...conditions, newCondition(conditions)])}
        >
          {t('rules.addCondition')}
        </Button>
      )}
    </Fieldset>
  );
};
