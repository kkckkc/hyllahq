import { withUsedMode } from '@hyllahq/api-types/ruleActionConversion';
import {
  type RuleAction,
  ruleActionSchema,
  type RuleDraft,
  type RuleFilter,
  ruleFilterInputSchema
} from '@hyllahq/api-types/rulesContract';
import type { RuleDefinition } from './db/rulesDatabase';

const finishedAction = (action: RuleDraft['actions'][number]): RuleAction[] => {
  // Any value is accepted there, so that there is none is not refused
  if (action.kind === 'default' && action.value === undefined) return [];
  const parsed = ruleActionSchema.safeParse(action);
  return parsed.success ? [parsed.data] : [];
};

const finishedCondition = (
  condition: RuleDraft['record_filter']['conditions'][number]
): RuleFilter['conditions'] =>
  ruleFilterInputSchema.safeParse({ match: 'all', conditions: [condition] }).data?.conditions ?? [];

/** What is finished in a draft, as a definition that everything that reads rules can read. */
export const finishedPartOf = ({
  record_filter,
  locales,
  channels,
  mode,
  output,
  actions
}: RuleDraft): RuleDefinition => ({
  record_filter: {
    match: record_filter.match,
    conditions: record_filter.conditions.flatMap(finishedCondition)
  },
  output,
  ...withUsedMode({
    locales,
    channels,
    mode,
    actions: actions.flatMap(finishedAction)
  })
});
