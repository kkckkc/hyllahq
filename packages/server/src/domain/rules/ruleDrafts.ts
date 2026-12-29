import { noActions, withUsedMode } from '@hyllahq/api-types/ruleActionConversion';
import {
  type RuleAction,
  ruleActionSchema,
  ruleCheckInputSchema,
  type RuleDraft,
  type RuleFilter,
  ruleFilterInputSchema
} from '@hyllahq/api-types/rulesContract';
import type { RuleDefinition } from './db/rulesDatabase';

const finishedAction = (action: RuleDraft['actions'][number]): RuleAction[] => {
  // Any value is accepted there, so that there is none is not refused
  const { value, values = {} } = action;
  if (action.kind === 'default' && value === undefined && Object.keys(values).length === 0) {
    return [];
  }
  const parsed = ruleActionSchema.safeParse({
    ...action,
    pairs: action.pairs?.filter(({ from, to }) => from !== undefined && to !== undefined)
  });
  return parsed.success ? [parsed.data] : [];
};

const finishedCondition = (
  condition: RuleDraft['record_filter']['conditions'][number]
): RuleFilter['conditions'] =>
  ruleFilterInputSchema.safeParse({ match: 'all', conditions: [condition] }).data?.conditions ?? [];

const finishedFilter = ({ match, conditions }: RuleDraft['record_filter']): RuleFilter => ({
  match,
  conditions: conditions.flatMap(finishedCondition)
});

/** What is finished in a draft, as a definition that everything that reads rules can read. */
export const finishedPartOf = ({
  record_filter,
  locales,
  channels,
  catalogs = [],
  mode,
  output,
  runs = 'on_change',
  actions,
  check
}: RuleDraft): RuleDefinition => {
  const filter = finishedFilter(record_filter);
  if (check) {
    const finished = ruleCheckInputSchema.safeParse({
      ...check,
      requirement: finishedFilter(check.requirement)
    });
    return {
      record_filter: filter,
      output: 'write',
      runs: 'on_change',
      ...noActions({ locales, channels }),
      ...(finished.success && { check: finished.data })
    };
  }
  return {
    record_filter: filter,
    ...(catalogs.length > 0 && { catalogs }),
    output,
    runs,
    ...withUsedMode({
      locales,
      channels,
      mode,
      actions: actions.flatMap(finishedAction)
    })
  };
};
