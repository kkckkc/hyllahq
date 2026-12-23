import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { Rule, RuleInput, RuleKind, RuleMode } from '@hyllahq/api-types/rulesContract';
import { unscoped } from '@hyllahq/api-types/valuesContract';
import { changeFromDraft, draftFromValue, type ValueDraft } from '../catalog/valueDraft';

export type RuleDraft = {
  name: string;
  code: string;
  entityTypeId: string;
  familyIds: string[];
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
  code: '',
  entityTypeId: '',
  familyIds: [],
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

export const draftOf = (rule: Rule, attributes: readonly Attribute[]): RuleDraft => {
  const { action, target } = rule;
  const draft: RuleDraft = {
    ...emptyDraft,
    name: rule.name,
    code: rule.code,
    entityTypeId: rule.entity_type_id,
    familyIds: rule.family_ids,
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
  return {
    name: draft.name.trim(),
    enabled: draft.enabled,
    family_ids: draft.familyIds,
    target: { attribute_id: target.id, locales, channels },
    action
  };
};
