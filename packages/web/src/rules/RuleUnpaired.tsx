import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { optionLabel } from '@hyllahq/api-types/attributeTypes/values';
import { pairSourceOf } from '@hyllahq/api-types/ruleMap';
import type { RuleTotals } from '@hyllahq/api-types/rulesContract';
import { Button } from '@hyllahq/components/Button';
import { format, t } from '../i18n/i18n';
import type { NewRuleInput } from './ruleDraft';
import styles from './RulePreview.module.css';

/** How many values of a table are listed; all are added */
const SHOWN = 20;

const wordsOf = (value: unknown, source: Attribute | undefined) => {
  if (typeof value === 'boolean') return value ? t('common.yes') : t('common.no');
  if (typeof value === 'number') return format().number(value);
  const attribute = source && pairSourceOf(source);
  return attribute?.type === 'select'
    ? optionLabel(attribute.config.options, value)
    : String(value);
};

/** The values the records have that a table of the rule has no pair for, to add to it. */
export const RuleUnpaired = ({
  sum,
  actions,
  attributes,
  onAdd
}: {
  sum: Pick<RuleTotals, 'unpaired' | 'unpaired_truncated'>;
  actions: NewRuleInput['actions'];
  attributes: readonly Attribute[];
  onAdd: (attributeId: string, values: unknown[]) => void;
}) =>
  actions.map(action => {
    const values = sum.unpaired.filter(({ attribute_id }) => attribute_id === action.attribute_id);
    if (action.kind !== 'map' || values.length === 0) return null;
    const source = attributes.find(({ id }) => id === action.from.attribute_id);
    const title = t('rules.unpaired', { name: source?.label ?? '' });
    return (
      <section key={action.attribute_id} className={styles.totals} aria-label={title}>
        <div className={styles.header}>
          <h3 className={styles.subheading}>{title}</h3>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              onAdd(
                action.attribute_id,
                values.map(({ value }) => value)
              )
            }
          >
            {t('rules.unpairedAdd')}
          </Button>
        </div>
        <ul className={styles.reasons}>
          {values.slice(0, SHOWN).map(({ value, count }) => (
            <li key={String(value)}>
              {t('rules.unpairedValue', { value: wordsOf(value, source), number: count })}
            </li>
          ))}
          {values.length > SHOWN && (
            <li>{t('rules.andMore', { number: values.length - SHOWN })}</li>
          )}
        </ul>
        {sum.unpaired_truncated && <p className={styles.muted}>{t('rules.unpairedTruncated')}</p>}
      </section>
    );
  });
