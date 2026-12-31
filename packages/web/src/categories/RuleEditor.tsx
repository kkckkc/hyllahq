import { NOT_IN_CATEGORIES } from '@hyllahq/api-types/categoriesContract';
import { useQuery } from '@tanstack/react-query';
import { ChoiceSelect } from '../channels/ChoiceSelect';
import { ConditionEditor } from '../criteria/ConditionEditor';
import { withoutRow, withTest } from '../criteria/conditionRows';
import { MatchSelect } from '../criteria/MatchSelect';
import { useConditionFields } from '../criteria/useConditionFields';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import {
  criteriaOf,
  finishedRows,
  MAX_RULE_ROWS,
  type RuleDraft,
  withAsked,
  withEmptyRow,
  withEntityType,
  withField,
  withRow
} from './ruleDraft';
import styles from './RuleEditor.module.css';
import type { RuleExceptions } from './categoryQueries';
import { useRulePreview } from './useRulePreview';
import type { ConditionField } from '../criteria/conditionRows';

/** The criteria of a smart category: what it includes, and the conditions that must match. */
export const RuleEditor = ({
  draft,
  exceptions,
  onChange
}: {
  draft: RuleDraft;
  /** The exceptions that a preview shown by the caller counts, so that both ask for the same */
  exceptions?: RuleExceptions;
  onChange: (draft: RuleDraft) => void;
}) => {
  const types = useQuery(entityTypesQuery(useWorkspaceId())).data ?? [];
  const { counts } = useRulePreview(draft, exceptions);
  return (
    <RuleConditions
      draft={draft}
      // A type that can no longer be categorised still shows in the rule that holds it
      types={types.filter(one => one.can_be_categorized || one.id === draft.entityTypeId)}
      without={NOT_IN_CATEGORIES}
      counts={counts}
      levels
      onChange={onChange}
    />
  );
};

/** What records of one type are included, and the conditions that they must match. */
export const RuleConditions = ({
  draft,
  types,
  without,
  counts,
  levels = false,
  onChange
}: {
  draft: RuleDraft;
  /** The record types to choose from */
  types: readonly { id: string; label: string }[];
  /** What the conditions cannot be about */
  without: readonly ConditionField[];
  /** How many records each row matches alone, by its key */
  counts: ReadonlyMap<number, number>;
  /** Whether the conditions can be about the variants instead */
  levels?: boolean;
  onChange: (draft: RuleDraft) => void;
}) => {
  const variants = draft.appliesTo === 'variants';
  const { attributes, groups, contextOf } = useConditionFields({
    entityTypeId: draft.entityTypeId,
    // Only the families asked for matter to what is offered
    filter: criteriaOf(draft, []).record_filter,
    without,
    variants
  });
  const finished = finishedRows(draft, attributes);

  return (
    <>
      <div className={styles.sentence}>
        <span>{t('categories.ruleInclude')}</span>
        <ChoiceSelect
          label={t('categories.ruleRecordType')}
          className={styles.short}
          value={draft.entityTypeId}
          items={types.map(one => ({ value: one.id, label: one.label }))}
          onChange={type => onChange(withEntityType(draft, type))}
        />
        {levels && (
          <ChoiceSelect
            label={t('categories.ruleLevel')}
            className={styles.short}
            value={draft.appliesTo}
            items={[
              { value: 'records', label: t('categories.ruleLevelRecords') },
              { value: 'variants', label: t('categories.ruleLevelVariants') }
            ]}
            onChange={level => onChange({ ...draft, appliesTo: level as RuleDraft['appliesTo'] })}
          />
        )}
        <span>{t('categories.ruleThatMatch')}</span>
        <MatchSelect match={draft.match} onChange={match => onChange({ ...draft, match })} />
      </div>
      <ConditionEditor
        rows={draft.rows}
        judged={t(variants ? 'categories.ruleVariantsHint' : 'categories.ruleRecordsHint')}
        noneText={t('categories.ruleNone')}
        maxRows={MAX_RULE_ROWS}
        attributes={attributes}
        groupsOf={() => groups}
        noteOf={({ key }) => {
          if (!finished.some(one => one.row.key === key)) return t('categories.ruleUnfinished');
          const count = counts.get(key);
          return count === undefined ? undefined : t('categories.ruleAlone', { count });
        }}
        contextOf={({ key }) =>
          contextOf(finished.filter(one => one.row.key !== key).map(one => one.condition))
        }
        onAdd={() => onChange(withEmptyRow(draft))}
        onRemove={key => onChange({ ...draft, rows: withoutRow(draft.rows, key) })}
        onField={(key, { field, attributeId }) =>
          onChange(
            withField(
              draft,
              key,
              field,
              attributes.find(one => one.id === attributeId)
            )
          )
        }
        onTest={(key, test) => onChange(withRow(draft, key, row => withTest(row, test)))}
        onAsked={(key, change) => onChange(withAsked(draft, key, change))}
        onValue={(key, value) => onChange(withRow(draft, key, row => ({ ...row, value })))}
      />
    </>
  );
};
