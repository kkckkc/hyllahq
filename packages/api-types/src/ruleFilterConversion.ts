import type { AttributeCondition } from './recordFilter';
import { sameFilter } from './recordFilterConversion';
import type { OldRuleCondition, RuleFilter } from './rulesContract';

/** Which records a rule was about before it had a filter. All conditions had to hold. */
export type OldRuleForm = {
  /** Empty for every family */
  family_ids: string[];
  conditions: OldRuleCondition[];
};

/** The most conditions of a rule in the old form. */
export const MAX_OLD_RULE_CONDITIONS = 20;
/** The most families of a rule in the old form. */
export const MAX_OLD_RULE_FAMILIES = 100;

const fromOldCondition = ({ operator, attribute_id, ...rest }: OldRuleCondition) =>
  ({ field: 'attribute', attribute_id, op: operator, ...rest }) as AttributeCondition;

/** The filter that asks the same as the old form. */
export const fromOldRule = ({
  family_ids,
  conditions = []
}: {
  family_ids: readonly string[];
  conditions?: readonly OldRuleCondition[] | undefined;
}): RuleFilter => ({
  match: 'all',
  conditions: [
    ...(family_ids.length === 0
      ? []
      : [{ field: 'family' as const, op: 'any_of' as const, values: [...new Set(family_ids)] }]),
    ...conditions.map(fromOldCondition)
  ]
});

/** The old form of the filter, or null when that cannot say the same. */
export const toOldRule = ({ match, conditions }: RuleFilter): OldRuleForm | null => {
  if (match === 'any' && conditions.length > 1) return null;
  const old: OldRuleForm = { family_ids: [], conditions: [] };
  for (const condition of conditions) {
    if (condition.field === 'family') {
      if (condition.op !== 'any_of' || old.family_ids.length > 0) return null;
      old.family_ids = condition.values;
    } else if (condition.op === 'equals') {
      const { attribute_id, value } = condition;
      old.conditions.push({ operator: 'equals', attribute_id, value });
    } else if (condition.op === 'is_empty' || condition.op === 'is_not_empty') {
      old.conditions.push({ operator: condition.op, attribute_id: condition.attribute_id });
    } else {
      return null;
    }
  }
  return old.family_ids.length > MAX_OLD_RULE_FAMILIES ||
    old.conditions.length > MAX_OLD_RULE_CONDITIONS
    ? null
    : old;
};

/** For `refine`: that a rule given in both forms asks the same, as when a response is sent back. */
export const ruleFormsAgree = ({
  record_filter,
  family_ids,
  conditions
}: {
  record_filter?: RuleFilter | undefined;
  family_ids?: string[] | undefined;
  conditions?: OldRuleCondition[] | undefined;
}) => {
  if (record_filter === undefined || (family_ids === undefined && conditions === undefined)) {
    return true;
  }
  return sameFilter(fromOldRule({ family_ids: family_ids ?? [], conditions }), record_filter);
};
