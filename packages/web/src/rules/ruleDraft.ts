import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { type AttributeTest, filterTestsOf } from '@hyllahq/api-types/attributeTypes/filterTests';
import {
  type Rule,
  type RuleAction,
  type RuleDraft as UnfinishedRule,
  type RuleFilter,
  type RuleKind,
  type RuleMode,
  type RuleOutput,
  ruleTestsOf
} from '@hyllahq/api-types/rulesContract';
import type { RuleActions } from '@hyllahq/api-types/ruleActionConversion';
import { unscoped } from '@hyllahq/api-types/valuesContract';
import { changeFromDraft, draftFromValue, type ValueDraft } from '../catalog/valueDraft';
import {
  conditionOf,
  type ConditionRow,
  rowOf,
  testsFor,
  wholeValue
} from '../criteria/conditionRows';
import type { Condition } from '@hyllahq/api-types/recordFilter';
import { type LimitDraft, limitDraft, limitOf, NO_LIMIT } from '../lib/templateLimitDraft';
import type { RuleScopes } from './ruleScopes';

/** A rule as the editor sends it, without the deprecated forms and the status it gets. */
export type NewRuleInput = RuleActions & {
  name: string;
  record_filter: RuleFilter;
  output: RuleOutput;
};

export type ActionDraft = {
  /** Tells the actions of a draft apart while they are moved */
  key: number;
  kind: RuleKind;
  attributeId: string;
  /** The default, as typed; null until something is */
  value: ValueDraft | null;
  fromAttributeId: string;
  /** Null to copy each language from itself; empty until one is chosen */
  fromLocale: string | null;
  /** As `fromLocale`, for channels */
  fromChannel: string | null;
  template: string;
  /** The most the text of the template can hold */
  limit: LimitDraft;
  formula: string;
  /** What a calculation writes a price in */
  currency: string;
  /** Why the action as it was saved cannot be applied; gone once it is changed */
  problem: string | null;
};

export type RuleDraft = {
  name: string;
  entityTypeId: string;
  match: RuleFilter['match'];
  conditions: ConditionRow[];
  locales: string[];
  channels: string[];
  mode: RuleMode;
  output: RuleOutput;
  /** In the order they build on each other; never empty */
  actions: ActionDraft[];
};

export const emptyAction: ActionDraft = {
  key: 0,
  kind: 'default',
  attributeId: '',
  value: null,
  fromAttributeId: '',
  fromLocale: null,
  fromChannel: null,
  template: '',
  limit: NO_LIMIT,
  formula: '',
  currency: '',
  problem: null
};

export const emptyDraft: RuleDraft = {
  name: '',
  entityTypeId: '',
  match: 'all',
  conditions: [],
  locales: [],
  channels: [],
  mode: 'fill_empty',
  output: 'write',
  actions: [emptyAction]
};

export const withEmptyAction = (actions: readonly ActionDraft[]): ActionDraft[] => [
  ...actions,
  { ...emptyAction, key: Math.max(-1, ...actions.map(({ key }) => key)) + 1 }
];

export const withChangedAction = (
  actions: readonly ActionDraft[],
  key: number,
  next: Partial<ActionDraft>
): ActionDraft[] =>
  actions.map(action => (action.key === key ? { ...action, problem: null, ...next } : action));

/** The actions with one a place further up or down; what they read may then come too late. */
export const withMovedAction = (
  actions: readonly ActionDraft[],
  key: number,
  direction: 'up' | 'down'
): ActionDraft[] => {
  const from = actions.findIndex(action => action.key === key);
  const to = from + (direction === 'up' ? -1 : 1);
  if (from === -1 || to < 0 || to >= actions.length) return [...actions];
  return actions
    .with(from, { ...actions[to]!, problem: null })
    .with(to, { ...actions[from]!, problem: null });
};

/** The draft of a new rule, which is for these languages and channels until others are chosen. */
export const newDraft = (starting: RuleScopes): RuleDraft => ({ ...emptyDraft, ...starting });

const chosen = (scope: string | undefined) =>
  scope === undefined || scope === unscoped ? null : scope;

/** The tests a condition of a rule offers, which are more than in a search for some types. */
export const testsOf = (attribute: Attribute): readonly AttributeTest[] => {
  const searched = filterTestsOf(attribute.type);
  return [
    ...ruleTestsOf(attribute.type).filter(test => !searched.includes(test)),
    ...testsFor('attribute', attribute)
  ];
};

/** The condition on another attribute, which has values of its own. */
export const withAttribute = (row: ConditionRow, attribute: Attribute): ConditionRow => {
  const tests = testsOf(attribute);
  return {
    key: row.key,
    field: 'attribute',
    attributeId: attribute.id,
    test: tests.find(test => test === row.test) ?? tests[0]!,
    asked: {}
  };
};

type RuleCondition = RuleFilter['conditions'][number];

/** The condition a row stands for; null while something is left out or its attribute is gone. */
export const ruleConditionOf = (
  row: ConditionRow,
  attributes: readonly Attribute[]
): RuleCondition | null => {
  if (row.field === 'attribute' && !attributes.some(({ id }) => id === row.attributeId)) {
    return null;
  }
  // Rows are only about what a rule can ask
  return conditionOf(row, attributes) as RuleCondition | null;
};

/** The languages or channels of a rule; those to start with when what it writes does not vary. */
const scopesOf = (codes: string[], starting: string[]) =>
  codes.includes(unscoped) ? starting : codes;

const actionDraftOf = (
  { problem, ...action }: Rule['actions'][number],
  key: number,
  attributes: readonly Attribute[]
): ActionDraft => {
  const draft = {
    ...emptyAction,
    key,
    kind: action.kind,
    attributeId: action.attribute_id,
    problem
  };
  if (action.kind === 'default') {
    const attribute = attributes.find(candidate => candidate.id === action.attribute_id);
    return { ...draft, value: attribute ? draftFromValue(attribute, action.value) : null };
  }
  if (action.kind === 'derive') {
    return { ...draft, template: action.template, limit: limitDraft(action.limit) };
  }
  if (action.kind === 'calculate') {
    return { ...draft, formula: action.formula, currency: action.currency ?? '' };
  }
  return {
    ...draft,
    fromAttributeId: action.from.attribute_id,
    fromLocale: chosen(action.from.locale),
    fromChannel: chosen(action.from.channel)
  };
};

/** The form of an action that can be unfinished. */
const unfinishedActionDraftOf = (
  action: UnfinishedRule['actions'][number],
  key: number,
  attributes: readonly Attribute[]
): ActionDraft => {
  const attribute = attributes.find(({ id }) => id === action.attribute_id);
  return {
    ...emptyAction,
    key,
    kind: action.kind,
    attributeId: action.attribute_id ?? '',
    value: attribute && action.value !== undefined ? draftFromValue(attribute, action.value) : null,
    fromAttributeId: action.from?.attribute_id ?? '',
    fromLocale: chosen(action.from?.locale),
    fromChannel: chosen(action.from?.channel),
    template: action.template ?? '',
    limit: limitDraft(action.limit),
    formula: action.formula ?? '',
    currency: action.currency ?? ''
  };
};

/** The form of a rule that was saved as a draft, with what was missing still missing. */
const formOfUnfinished = (
  entityTypeId: string,
  { record_filter, actions, ...rest }: UnfinishedRule,
  attributes: readonly Attribute[]
): RuleDraft => ({
  ...rest,
  entityTypeId,
  match: record_filter.match,
  // A row holds what is asked, whether or not that is a whole condition
  conditions: record_filter.conditions.map((one, key) => rowOf(one as Condition, key)),
  actions:
    actions.length === 0
      ? [emptyAction]
      : actions.map((action, key) => unfinishedActionDraftOf(action, key, attributes))
});

const formOfFinished = (
  rule: Rule,
  attributes: readonly Attribute[],
  starting: RuleScopes
): RuleDraft => ({
  name: rule.name,
  entityTypeId: rule.entity_type_id,
  match: rule.record_filter.match,
  conditions: rule.record_filter.conditions.map(rowOf),
  locales: scopesOf(rule.locales, starting.locales),
  channels: scopesOf(rule.channels, starting.channels),
  mode: rule.mode,
  output: rule.output,
  actions: rule.actions.map((action, key) => actionDraftOf(action, key, attributes))
});

export const draftOf = (
  rule: Rule,
  attributes: readonly Attribute[],
  starting: RuleScopes
): RuleDraft =>
  rule.draft
    ? formOfUnfinished(rule.entity_type_id, rule.draft, attributes)
    : formOfFinished(rule, attributes, starting);

/** The scopes to write: those chosen, or none for an attribute that does not vary by them. */
const scopes = (varies: boolean, codes: string[]) =>
  varies ? (codes.length > 0 ? codes : null) : [unscoped];

/**
 * Where a copy reads: nothing for the language or channel written, which the target then has to
 * vary by. Null while one has to be chosen.
 */
const copiedFrom = <K extends 'locale' | 'channel'>(
  key: K,
  from: string | null,
  fromVaries: boolean,
  targetVaries: boolean
): { [P in K]?: string } | null => {
  if (!fromVaries) return { [key]: unscoped } as { [P in K]?: string };
  if (from === null) return targetVaries ? {} : null;
  return from === '' ? null : ({ [key]: from } as { [P in K]?: string });
};

const actionOf = (draft: ActionDraft, attributes: readonly Attribute[]): RuleAction | null => {
  const target = attributes.find(candidate => candidate.id === draft.attributeId);
  if (!target) return null;
  const attribute_id = target.id;
  if (draft.kind === 'default') {
    if (draft.value === null) return null;
    const change = changeFromDraft(target, draft.value);
    return change.action === 'set' ? { kind: 'default', attribute_id, value: change.value } : null;
  }
  if (draft.kind === 'derive') {
    const limit = limitOf(draft.limit);
    return draft.template.trim() === '' || limit === null
      ? null
      : { kind: 'derive', attribute_id, template: draft.template, ...limit };
  }
  if (draft.kind === 'calculate') {
    const formula = draft.formula.trim();
    if (formula === '') return null;
    if (target.type !== 'price') return { kind: 'calculate', attribute_id, formula };
    return /^[A-Z]{3}$/.test(draft.currency)
      ? { kind: 'calculate', attribute_id, formula, currency: draft.currency }
      : null;
  }
  const from = attributes.find(candidate => candidate.id === draft.fromAttributeId);
  if (!from) return null;
  const locale = copiedFrom('locale', draft.fromLocale, from.localizable, target.localizable);
  const channel = copiedFrom('channel', draft.fromChannel, from.scopable, target.scopable);
  if (!locale || !channel) return null;
  return { kind: 'copy', attribute_id, from: { attribute_id: from.id, ...locale, ...channel } };
};

/** The attributes the actions write, of those that have one chosen. */
export const writtenBy = (
  actions: readonly Pick<ActionDraft, 'attributeId'>[],
  attributes: readonly Attribute[]
) => actions.flatMap(({ attributeId }) => attributes.find(({ id }) => id === attributeId) ?? []);

/** The rule a draft stands for; null while something it needs is left out. */
export const ruleOf = (draft: RuleDraft, attributes: readonly Attribute[]): NewRuleInput | null => {
  if (draft.name.trim() === '') return null;
  const actions = draft.actions.map(action => actionOf(action, attributes));
  if (!actions.every(action => action !== null)) return null;
  const written = writtenBy(draft.actions, attributes);
  const locales = scopes(
    written.some(({ localizable }) => localizable),
    draft.locales
  );
  const channels = scopes(
    written.some(({ scopable }) => scopable),
    draft.channels
  );
  if (!locales || !channels) return null;
  const conditions = draft.conditions.map(row => ruleConditionOf(row, attributes));
  if (!conditions.every(condition => condition !== null)) return null;
  return {
    name: draft.name.trim(),
    record_filter: { match: draft.match, conditions },
    locales,
    channels,
    mode: draft.mode,
    output: draft.output,
    actions
  };
};

/** What there is of an action; null when the length typed for it cannot be read. */
const unfinishedActionOf = (
  draft: ActionDraft,
  attributes: readonly Attribute[]
): UnfinishedRule['actions'][number] | null => {
  const { kind, attributeId, value, fromAttributeId, fromLocale, fromChannel } = draft;
  const about = { kind, ...(attributeId === '' ? {} : { attribute_id: attributeId }) };
  if (kind === 'default') {
    const attribute = attributes.find(({ id }) => id === attributeId);
    const change = attribute && value ? changeFromDraft(attribute, value) : undefined;
    return change?.action === 'set' ? { ...about, value: change.value } : about;
  }
  if (kind === 'derive') {
    const limit = limitOf(draft.limit);
    return limit === null ? null : { ...about, template: draft.template, ...limit };
  }
  if (kind === 'calculate') {
    return { ...about, formula: draft.formula, currency: draft.currency };
  }
  return {
    ...about,
    from: {
      ...(fromAttributeId === '' ? {} : { attribute_id: fromAttributeId }),
      ...(fromLocale === null ? {} : { locale: fromLocale }),
      ...(fromChannel === null ? {} : { channel: fromChannel })
    }
  };
};

const limitText = (limit: string | number | undefined) =>
  limit === undefined || limit === '' ? undefined : String(limit);

const unfinishedConditionOf = (
  row: ConditionRow,
  attributes: readonly Attribute[]
): UnfinishedRule['record_filter']['conditions'][number] => {
  const { field, attributeId, test, asked } = row;
  return {
    // Rows are only about what a rule can ask
    field: field as 'attribute' | 'family' | null,
    attribute_id: attributeId,
    op: test,
    values: asked.values && [...asked.values],
    min: limitText(asked.min),
    max: limitText(asked.max),
    value: wholeValue(row, attributes)
  };
};

/** The form as it is saved as a draft, finished or not; null while it has no name or a bad length. */
export const unfinishedOf = (
  draft: RuleDraft,
  attributes: readonly Attribute[]
): UnfinishedRule | null => {
  const actions = draft.actions.map(action => unfinishedActionOf(action, attributes));
  if (draft.name.trim() === '' || !actions.every(action => action !== null)) return null;
  return {
    name: draft.name.trim(),
    record_filter: {
      match: draft.match,
      conditions: draft.conditions.map(row => unfinishedConditionOf(row, attributes))
    },
    locales: draft.locales,
    channels: draft.channels,
    mode: draft.mode,
    output: draft.output,
    actions
  };
};
