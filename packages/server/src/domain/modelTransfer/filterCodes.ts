import type {
  ModelCatalogCriterion,
  ModelCategoryFilter,
  ModelCondition,
  ModelItem,
  ModelRuleFilter
} from '@hyllahq/api-types/modelTransferContract';
import type { Condition, RecordFilter } from '@hyllahq/api-types/recordFilter';
import { fromOldActions, noActions, withUsedMode } from '@hyllahq/api-types/ruleActionConversion';
import { fromOldRule } from '@hyllahq/api-types/ruleFilterConversion';
import type { OldRuleCondition, RuleFilter } from '@hyllahq/api-types/rulesContract';

type ToCodes = { attribute: (id: string) => string; family: (id: string) => string };
type ToIds = {
  attribute: (code: string) => Promise<string>;
  family: (code: string) => Promise<string>;
};

/** The filter of a smart category with attributes and families named by code. */
export const recordFilterToCodes = (
  { match, conditions }: RecordFilter,
  codes: ToCodes
): ModelCategoryFilter => ({
  match,
  conditions: conditions.map(condition => {
    if (condition.field === 'family') {
      return { ...condition, values: condition.values.map(codes.family) };
    }
    if (condition.field === 'attribute') {
      const { attribute_id, ...rest } = condition;
      return { ...rest, attribute: codes.attribute(attribute_id) };
    }
    // The others name things by code already, and a smart category has none that do not
    return condition as ModelCondition;
  })
});

type ModelCatalogFilter = ModelCatalogCriterion['record_filter'];
type CategoryRef = { tree: string; code: string };

/** The filter of a catalog, which can also ask for categories, with everything named by code. */
export const catalogFilterToCodes = (
  { match, conditions }: RecordFilter,
  codes: ToCodes & { category: (id: string) => CategoryRef }
): ModelCatalogFilter => ({
  match,
  conditions: conditions.flatMap((condition): ModelCatalogFilter['conditions'] =>
    condition.field === 'category'
      ? [{ ...condition, values: condition.values.map(codes.category) }]
      : recordFilterToCodes({ match, conditions: [condition] }, codes).conditions
  )
});

/** The filter of a rule with attributes and families named by code. */
export const filterToCodes = (filter: RuleFilter, codes: ToCodes) =>
  recordFilterToCodes(filter, codes) as ModelRuleFilter;

/** The filter with attributes and families by the ids they have in a workspace. */
export const recordFilterFromCodes = async (
  { match, conditions }: ModelCategoryFilter,
  ids: ToIds
): Promise<RecordFilter> => ({
  match,
  conditions: await Promise.all(
    conditions.map(async condition => {
      if (condition.field === 'family') {
        return { ...condition, values: await Promise.all(condition.values.map(ids.family)) };
      }
      if (condition.field === 'attribute') {
        const { attribute, ...rest } = condition;
        return { ...rest, attribute_id: await ids.attribute(attribute) };
      }
      return condition;
    })
  )
});

export const catalogFilterFromCodes = async (
  { match, conditions }: ModelCatalogFilter,
  ids: ToIds & { category: (ref: CategoryRef) => Promise<string> }
): Promise<RecordFilter> => ({
  match,
  conditions: (
    await Promise.all(
      conditions.map(async (condition): Promise<Condition[]> => {
        if (condition.field === 'category') {
          return [{ ...condition, values: await Promise.all(condition.values.map(ids.category)) }];
        }
        if (condition.field === 'uncategorized') return [condition];
        return (await recordFilterFromCodes({ match, conditions: [condition] }, ids)).conditions;
      })
    )
  ).flat()
});

export const filterFromCodes = async (filter: ModelRuleFilter, ids: ToIds) =>
  (await recordFilterFromCodes(filter, ids)) as RuleFilter;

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

type ModelRule = ModelItem<'rules'>;
type ModelRuleActions = Required<
  Pick<
    { [K in keyof ModelRule]: NonNullable<ModelRule[K]> },
    'locales' | 'channels' | 'mode' | 'actions'
  >
>;

/** What a rule in a document does, also in one from before rules could have several actions. */
export const ruleActionsOfItem = ({
  locales,
  channels,
  mode,
  actions,
  target,
  action,
  check
}: Pick<
  ModelRule,
  'check' | 'locales' | 'channels' | 'mode' | 'actions' | 'target' | 'action'
>): ModelRuleActions => {
  // A check without locales or channels has been refused
  if (check)
    return { ...noActions({ locales: locales ?? [], channels: channels ?? [] }), actions: [] };
  return withUsedMode(
    locales && channels && mode && actions
      ? { locales, channels, mode, actions }
      : (fromOldActions({ target: target!, action: action! }) as ModelRuleActions)
  );
};
