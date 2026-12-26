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
  fromLocale: string;
  fromChannel: string;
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
  fromLocale: '',
  fromChannel: '',
  template: '',
  formula: '',
  currency: ''
};

const chosen = (scope: string) => (scope === unscoped ? '' : scope);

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

export const draftOf = (rule: Rule, attributes: readonly Attribute[]): RuleDraft => {
  const { action, target } = rule;
  const draft: RuleDraft = {
    ...emptyDraft,
    name: rule.name,
    entityTypeId: rule.entity_type_id,
    match: rule.record_filter.match,
    conditions: rule.record_filter.conditions.flatMap(
      (condition, key) => rowOf(condition, key) ?? []
    ),
    enabled: rule.enabled,
    kind: action.kind,
    attributeId: target.attribute_id,
    locales: target.locales.filter(code => code !== unscoped),
    channels: target.channels.filter(code => code !== unscoped)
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
  if (from.localizable && draft.fromLocale === '') return null;
  if (from.scopable && draft.fromChannel === '') return null;
  return {
    kind: 'copy',
    mode: draft.mode,
    from: {
      attribute_id: from.id,
      locale: from.localizable ? draft.fromLocale : unscoped,
      channel: from.scopable ? draft.fromChannel : unscoped
    }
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
