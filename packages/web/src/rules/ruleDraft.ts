import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { type AttributeTest, filterTestsOf } from '@hyllahq/api-types/attributeTypes/filterTests';
import {
  type Rule,
  type RuleFilter,
  type RuleInput,
  type RuleKind,
  type RuleMode,
  ruleTestsOf
} from '@hyllahq/api-types/rulesContract';
import { unscoped } from '@hyllahq/api-types/valuesContract';
import { changeFromDraft, draftFromValue, type ValueDraft } from '../catalog/valueDraft';
import { conditionOf, type ConditionRow, rowOf, testsFor } from '../criteria/conditionRows';
import type { RuleScopes } from './ruleScopes';

export type RuleDraft = {
  name: string;
  entityTypeId: string;
  match: RuleFilter['match'];
  conditions: ConditionRow[];
  enabled: boolean;
  kind: RuleKind;
  attributeId: string;
  locales: string[];
  channels: string[];
  mode: RuleMode;
  /** The default, as typed; null until something is */
  value: ValueDraft | null;
  fromAttributeId: string;
  /** Null to copy each language from itself; empty until one is chosen */
  fromLocale: string | null;
  /** As `fromLocale`, for channels */
  fromChannel: string | null;
  template: string;
  formula: string;
  /** What a calculation writes a price in */
  currency: string;
};

export const emptyDraft: RuleDraft = {
  name: '',
  entityTypeId: '',
  match: 'all',
  conditions: [],
  enabled: true,
  kind: 'default',
  attributeId: '',
  locales: [],
  channels: [],
  mode: 'fill_empty',
  value: null,
  fromAttributeId: '',
  fromLocale: null,
  fromChannel: null,
  template: '',
  formula: '',
  currency: ''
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

export const draftOf = (
  rule: Rule,
  attributes: readonly Attribute[],
  starting: RuleScopes
): RuleDraft => {
  const { action, target } = rule;
  const draft: RuleDraft = {
    ...emptyDraft,
    name: rule.name,
    entityTypeId: rule.entity_type_id,
    match: rule.record_filter.match,
    conditions: rule.record_filter.conditions.map(rowOf),
    enabled: rule.enabled,
    kind: action.kind,
    attributeId: target.attribute_id,
    locales: scopesOf(target.locales, starting.locales),
    channels: scopesOf(target.channels, starting.channels)
  };
  if (action.kind === 'default') {
    const attribute = attributes.find(candidate => candidate.id === target.attribute_id);
    return { ...draft, value: attribute ? draftFromValue(attribute, action.value) : null };
  }
  if (action.kind === 'derive') {
    return { ...draft, mode: action.mode, template: action.template };
  }
  if (action.kind === 'calculate') {
    return {
      ...draft,
      mode: action.mode,
      formula: action.formula,
      currency: action.currency ?? ''
    };
  }
  return {
    ...draft,
    mode: action.mode,
    fromAttributeId: action.from.attribute_id,
    fromLocale: chosen(action.from.locale),
    fromChannel: chosen(action.from.channel)
  };
};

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

const actionOf = (
  draft: RuleDraft,
  target: Attribute,
  attributes: readonly Attribute[]
): RuleInput['action'] | null => {
  if (draft.kind === 'default') {
    if (draft.value === null) return null;
    const change = changeFromDraft(target, draft.value);
    return change.action === 'set' ? { kind: 'default', value: change.value } : null;
  }
  if (draft.kind === 'derive') {
    return draft.template.trim() === ''
      ? null
      : { kind: 'derive', template: draft.template, mode: draft.mode };
  }
  if (draft.kind === 'calculate') {
    const formula = draft.formula.trim();
    if (formula === '') return null;
    if (target.type !== 'price') return { kind: 'calculate', formula, mode: draft.mode };
    return /^[A-Z]{3}$/.test(draft.currency)
      ? { kind: 'calculate', formula, currency: draft.currency, mode: draft.mode }
      : null;
  }
  const from = attributes.find(candidate => candidate.id === draft.fromAttributeId);
  if (!from) return null;
  const locale = copiedFrom('locale', draft.fromLocale, from.localizable, target.localizable);
  const channel = copiedFrom('channel', draft.fromChannel, from.scopable, target.scopable);
  if (!locale || !channel) return null;
  return {
    kind: 'copy',
    mode: draft.mode,
    from: { attribute_id: from.id, ...locale, ...channel }
  };
};

/** The rule a draft stands for; null while something it needs is left out. */
export const ruleOf = (draft: RuleDraft, attributes: readonly Attribute[]): RuleInput | null => {
  const target = attributes.find(candidate => candidate.id === draft.attributeId);
  if (!target || draft.name.trim() === '') return null;
  const locales = scopes(target.localizable, draft.locales);
  const channels = scopes(target.scopable, draft.channels);
  const action = actionOf(draft, target, attributes);
  if (!locales || !channels || !action) return null;
  const conditions = draft.conditions.map(row => ruleConditionOf(row, attributes));
  if (!conditions.every(condition => condition !== null)) return null;
  return {
    name: draft.name.trim(),
    enabled: draft.enabled,
    record_filter: { match: draft.match, conditions },
    target: { attribute_id: target.id, locales, channels },
    action
  };
};
