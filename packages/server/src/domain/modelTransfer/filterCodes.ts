import type { ModelRuleFilter } from '@hyllahq/api-types/modelTransferContract';
import { fromOldRule } from '@hyllahq/api-types/ruleFilterConversion';
import type { OldRuleCondition, RuleFilter } from '@hyllahq/api-types/rulesContract';

/** The filter with attributes and families named by code. */
export const filterToCodes = (
  { match, conditions }: RuleFilter,
  codes: { attribute: (id: string) => string; family: (id: string) => string }
): ModelRuleFilter => ({
  match,
  conditions: conditions.map(condition => {
    if (condition.field === 'family') {
      return { ...condition, values: condition.values.map(codes.family) };
    }
    const { attribute_id, ...rest } = condition;
    return { ...rest, attribute: codes.attribute(attribute_id) };
  })
});

/** The filter with attributes and families by the ids they have in a workspace. */
export const filterFromCodes = async (
  { match, conditions }: ModelRuleFilter,
  ids: {
    attribute: (code: string) => Promise<string>;
    family: (code: string) => Promise<string>;
  }
): Promise<RuleFilter> => ({
  match,
  conditions: await Promise.all(
    conditions.map(async condition => {
      if (condition.field === 'family') {
        return { ...condition, values: await Promise.all(condition.values.map(ids.family)) };
      }
      const { attribute, ...rest } = condition;
      return { ...rest, attribute_id: await ids.attribute(attribute) };
    })
  )
});

const same = (code: string) => code;

type OldForm = {
  families?: string[] | undefined;
  conditions?: ({ attribute: string } & Record<string, unknown>)[] | undefined;
};

/**
 * The filter of a rule in a document from before rules had one. What the document leaves out stays
 * as the rule of this workspace has it.
 */
export const filterOfOldItem = (
  { families, conditions }: OldForm,
  mine: ModelRuleFilter | undefined
): ModelRuleFilter => {
  const old = (family_ids: string[], given: OldForm['conditions'] = []) =>
    filterToCodes(
      fromOldRule({
        family_ids,
        conditions: given.map(
          ({ attribute, ...rest }) => ({ ...rest, attribute_id: attribute }) as OldRuleCondition
        )
      }),
      { attribute: same, family: same }
    );
  if (conditions !== undefined) return old(families ?? [], conditions);
  if (mine === undefined) return old(families ?? []);
  // Families cannot be added to conditions of which only one has to hold
  if (families === undefined || (mine.match === 'any' && mine.conditions.length > 1)) return mine;
  return {
    match: 'all',
    conditions: [
      ...old(families).conditions,
      ...mine.conditions.filter(one => one.field !== 'family' || one.op !== 'any_of')
    ]
  };
};
