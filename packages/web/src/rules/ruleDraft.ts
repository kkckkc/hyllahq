import type { Attribute } from '@hyllahq/api-types/attributesContract';
import {
  NON_EQUALS_TYPES,
  type Rule,
  type RuleCondition,
  type RuleConditionOperator,
  type RuleInput,
  type RuleKind,
  type RuleMode
} from '@hyllahq/api-types/rulesContract';
import { unscoped } from '@hyllahq/api-types/valuesContract';
import { changeFromDraft, draftFromValue, type ValueDraft } from '../catalog/valueDraft';
import type { ConditionRow } from '../criteria/conditionRows';

export type RuleDraft = {
  name: string;
  entityTypeId: string;
  familyIds: string[];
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
  familyIds: [],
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

export const operatorsFor = (attribute: Attribute | undefined): RuleConditionOperator[] =>
  attribute && NON_EQUALS_TYPES.includes(attribute.type)
    ? ['is_empty', 'is_not_empty']
    : ['equals', 'is_empty', 'is_not_empty'];

/** The condition on another attribute, which has values of its own. */
export const withAttribute = (row: ConditionRow, attribute: Attribute): ConditionRow => {
  const operators = operatorsFor(attribute);
  return {
    key: row.key,
    field: 'attribute',
    attributeId: attribute.id,
    test: operators.find(operator => operator === row.test) ?? operators[0]!,
    asked: {},
    value: draftFromValue(attribute, undefined)
  };
};

/** The condition a row stands for; null while its attribute or value is left out. */
export const conditionOf = (
  { attributeId, test, value }: ConditionRow,
  attributes: readonly Attribute[]
): RuleCondition | null => {
  const attribute = attributes.find(candidate => candidate.id === attributeId);
  if (!attribute) return null;
  if (test === 'is_empty' || test === 'is_not_empty') {
    return { operator: test, attribute_id: attribute.id };
  }
  if (test !== 'equals') return null;
  const change = value && changeFromDraft(attribute, value);
  return change?.action === 'set'
    ? { operator: test, attribute_id: attribute.id, value: change.value }
    : null;
};

export const draftOf = (rule: Rule, attributes: readonly Attribute[]): RuleDraft => {
  const { action, target } = rule;
  const draft: RuleDraft = {
    ...emptyDraft,
    name: rule.name,
    entityTypeId: rule.entity_type_id,
    familyIds: rule.family_ids,
    conditions: rule.conditions.map((condition, key) => {
      const attribute = attributes.find(candidate => candidate.id === condition.attribute_id);
      const value = condition.operator === 'equals' ? condition.value : undefined;
      return {
        key,
        field: 'attribute',
        attributeId: condition.attribute_id,
        test: condition.operator,
        asked: {},
        ...(attribute ? { value: draftFromValue(attribute, value) } : { kept: value })
      };
    }),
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
  const conditions = draft.conditions.map(condition => conditionOf(condition, attributes));
  if (!conditions.every(condition => condition !== null)) return null;
  return {
    name: draft.name.trim(),
    enabled: draft.enabled,
    family_ids: draft.familyIds,
    conditions,
    target: { attribute_id: target.id, locales, channels },
    action
  };
};
