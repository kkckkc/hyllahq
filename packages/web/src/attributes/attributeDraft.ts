import { t } from '../i18n/i18n';
import type {
  Attribute,
  AttributeGroup,
  AttributeType,
  CreateAttribute
} from '@hyllahq/api-types/attributesContract';
import type { tableColumnKinds } from '@hyllahq/api-types/attributesContract';
import type { MeasurementFamily } from '@hyllahq/api-types/measurementUnits';
import type { TextFormat } from '@hyllahq/api-types/validation';
import {
  effectivePolicy,
  type PolicyGroup,
  policyOverlap
} from '@hyllahq/api-types/attributeOwnership';
import { widgetOf } from '../attributeTypes/registry';

export type ColumnKind = (typeof tableColumnKinds)[number];

export type ColumnDraft = {
  code: string;
  label: string;
  kind: ColumnKind;
  required: boolean;
  unit: string;
  /** Integer and decimal columns: the accepted range */
  min: number | null;
  max: number | null;
  /** Text columns */
  maxLength: number | null;
  pattern: string;
  /** Select columns only: "code=Label" pairs separated by commas */
  options: string;
  /** Saved columns keep their code and kind and cannot be removed */
  saved: boolean;
};

export type OptionDraft = {
  code: string;
  label: string;
  retired: boolean;
  /** Saved options keep their code and cannot be removed */
  saved: boolean;
};

/** The form state of an attribute; settings that do not apply to its type are left alone. */
export type Draft = {
  type: AttributeType;
  code: string;
  label: string;
  description: string;
  /** An attribute can be in several groups; the form edits the first and keeps the rest */
  groupIds: string[];
  localizable: boolean;
  scopable: boolean;
  keyAttribute: boolean;
  overridable: boolean;
  /**
   * The attribute's own sources that may write it, highest precedence first; the first owns it.
   * Null to inherit the precedence of its group, or the default
   */
  sources: string[] | null;
  archived: boolean;
  minLength: number | null;
  maxLength: number | null;
  /** A regular expression the whole value must match; empty for none */
  pattern: string;
  patternMessage: string;
  format: TextFormat | '';
  /** No other record may hold the same value */
  unique: boolean;
  /** A warning saves the value and flags the record instead of refusing it */
  severity: 'error' | 'warning';
  /** Multi-select: how many options may be chosen */
  minItems: number | null;
  maxItems: number | null;
  /** Dates, as YYYY-MM-DD, empty for no limit */
  dateMin: string;
  dateMax: string;
  notInPast: boolean;
  /** Measurements: decimal places of the typed amount, null for any */
  measurementDecimals: number | null;
  decimals: number;
  min: number | null;
  max: number | null;
  family: MeasurementFamily;
  unit: string;
  options: OptionDraft[];
  /** Comma separated, empty for any currency */
  currencies: string;
  columns: ColumnDraft[];
  /** Codes of the entity types an entity reference may point to */
  entityTypes: string[];
  multiple: boolean;
  /** The settings of a plugin's type */
  custom: Record<string, unknown>;
};

export const emptyDraft = (): Draft => ({
  type: 'text',
  code: '',
  label: '',
  description: '',
  groupIds: [],
  localizable: false,
  scopable: false,
  keyAttribute: false,
  overridable: false,
  sources: null,
  archived: false,
  minLength: null,
  maxLength: null,
  pattern: '',
  patternMessage: '',
  format: '',
  unique: false,
  severity: 'error',
  minItems: null,
  maxItems: null,
  dateMin: '',
  dateMax: '',
  notInPast: false,
  measurementDecimals: null,
  decimals: 0,
  min: null,
  max: null,
  family: 'length',
  unit: 'cm',
  options: [],
  currencies: '',
  columns: [],
  entityTypes: [],
  multiple: false,
  custom: {}
});

export const draftFrom = (attribute: Attribute): Draft => {
  const draft: Draft = {
    ...emptyDraft(),
    type: attribute.type,
    code: attribute.code,
    label: attribute.label,
    description: attribute.description,
    groupIds: attribute.group_ids,
    localizable: attribute.localizable,
    scopable: attribute.scopable,
    keyAttribute: attribute.key_attribute,
    overridable: attribute.overridable,
    sources: attribute.own_sources,
    archived: attribute.archived
  };
  if ('severity' in attribute.config && attribute.config.severity === 'warning') {
    draft.severity = 'warning';
  }

  return { ...draft, ...widgetOf(attribute.type).settings.fromConfig(attribute.config) };
};

export const configFrom = (draft: Draft): Record<string, unknown> =>
  widgetOf(draft.type).settings.toConfig(draft);

/** Replaces the first group, or removes it when null, leaving any other groups as they are. */
export const withPrimaryGroup = (groupIds: string[], groupId: string | null) => {
  const rest = groupIds.slice(1).filter(id => id !== groupId);
  return groupId === null ? rest : [groupId, ...rest];
};

export const createPayload = (draft: Draft): CreateAttribute =>
  ({
    code: draft.code,
    label: draft.label,
    description: draft.description,
    group_ids: draft.groupIds,
    localizable: draft.localizable,
    scopable: draft.scopable,
    key_attribute: draft.keyAttribute,
    overridable: draft.overridable,
    sources: draft.sources,
    type: draft.type,
    config: configFrom(draft)
  }) as CreateAttribute;

/**
 * The precedence that applies to the draft: its own, otherwise that of the group that sets one,
 * otherwise the default. `overlap` lists the groups when more than one would give it, which the
 * server refuses.
 */
export const draftPolicy = (
  draft: Pick<Draft, 'sources' | 'groupIds'>,
  groups: readonly Pick<AttributeGroup, 'id' | 'code' | 'label' | 'sources'>[]
) => {
  const byId = new Map(groups.map(group => [group.id, group]));
  const policyGroups: (PolicyGroup & { label: string })[] = draft.groupIds.flatMap(id => {
    const group = byId.get(id);
    return group ? [{ id, code: group.code, label: group.label, sources: group.sources }] : [];
  });
  const policy = effectivePolicy(draft.sources, policyGroups);
  const { from } = policy;
  const group = from.kind === 'group' ? policyGroups.find(g => g.id === from.group_id) : null;
  return {
    ...policy,
    /** Where the precedence comes from, in words */
    origin:
      policy.from.kind === 'attribute'
        ? t('attributes.originOwn')
        : group
          ? t('attributes.originGroup', { group: group.label })
          : t('attributes.originDefault'),
    overlap: policyOverlap(draft.sources, policyGroups).map(
      overlapping => policyGroups.find(g => g.id === overlapping.id)?.label ?? overlapping.code
    )
  };
};

/** Moves the source at `index` one step towards the top (-1) or bottom (1) of the list. */
export const moveSource = (sources: readonly string[], index: number, step: -1 | 1) => {
  const target = index + step;
  if (index < 0 || target < 0 || target >= sources.length) return [...sources];
  const moved = [...sources];
  [moved[index], moved[target]] = [moved[target]!, moved[index]!];
  return moved;
};

/** A code suggested from a label, such as "Net weight" becoming net_weight. */
export const codeFromLabel = (label: string) =>
  label
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^[^a-z]+/, '')
    .replace(/_+$/, '')
    .slice(0, 64);
