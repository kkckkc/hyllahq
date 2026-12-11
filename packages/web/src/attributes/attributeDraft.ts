import type {
  Attribute,
  AttributeGroup,
  AttributeType,
  CreateAttribute
} from '@hyllahq/api-types/attributesContract';
import type { tableColumnKinds } from '@hyllahq/api-types/attributesContract';
import {
  isMeasurementFamily,
  type MeasurementFamily,
  unitsInFamily
} from '@hyllahq/api-types/measurementUnits';
import type { TextFormat } from '@hyllahq/api-types/validation';
import {
  effectivePolicy,
  type PolicyGroup,
  policyOverlap
} from '@hyllahq/api-types/attributeOwnership';

export const typeLabels: Record<AttributeType, string> = {
  text: 'Text',
  rich_text: 'Rich text',
  number: 'Number',
  measurement: 'Measurement',
  select: 'Select',
  multi_select: 'Multi-select',
  boolean: 'Boolean',
  date: 'Date',
  price: 'Price',
  asset_reference: 'Asset reference',
  table: 'Table',
  entity_reference: 'Entity reference'
};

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

export const emptyColumnDraft = (): ColumnDraft => ({
  code: '',
  label: '',
  kind: 'text',
  required: false,
  unit: '',
  min: null,
  max: null,
  maxLength: null,
  pattern: '',
  options: '',
  saved: false
});

/** Parses "small=Small, large" into options; a code without a label is its own label. */
export const parseColumnOptions = (text: string) =>
  text
    .split(',')
    .map(part => part.trim())
    .filter(Boolean)
    .map(part => {
      const [code = '', ...label] = part.split('=');
      return {
        code: code.trim(),
        label: label.join('=').trim() || code.trim(),
        retired: false
      };
    });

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
  multiple: false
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

  switch (attribute.type) {
    case 'text':
      draft.minLength = attribute.config.min_length ?? null;
      draft.maxLength = attribute.config.max_length ?? null;
      draft.pattern = attribute.config.pattern ?? '';
      draft.patternMessage = attribute.config.pattern_message ?? '';
      draft.format = attribute.config.format ?? '';
      draft.unique = attribute.config.unique ?? false;
      break;
    case 'rich_text':
      draft.minLength = attribute.config.min_length ?? null;
      draft.maxLength = attribute.config.max_length ?? null;
      break;
    case 'number':
      draft.decimals = attribute.config.decimals;
      draft.unique = attribute.config.unique ?? false;
      draft.min = attribute.config.min ?? null;
      draft.max = attribute.config.max ?? null;
      break;
    case 'measurement':
      draft.family = attribute.config.family;
      draft.unit = attribute.config.default_unit;
      draft.min = attribute.config.min ?? null;
      draft.max = attribute.config.max ?? null;
      draft.measurementDecimals = attribute.config.decimals ?? null;
      break;
    case 'select':
      draft.options = attribute.config.options.map(option => ({
        ...option,
        saved: true
      }));
      break;
    case 'multi_select':
      draft.options = attribute.config.options.map(option => ({
        ...option,
        saved: true
      }));
      draft.minItems = attribute.config.min_items ?? null;
      draft.maxItems = attribute.config.max_items ?? null;
      break;
    case 'date':
      draft.dateMin = attribute.config.min ?? '';
      draft.dateMax = attribute.config.max ?? '';
      draft.notInPast = attribute.config.not_in_past ?? false;
      break;
    case 'price':
      draft.currencies = (attribute.config.currencies ?? []).join(', ');
      draft.min = attribute.config.min ?? null;
      draft.max = attribute.config.max ?? null;
      break;
    case 'table':
      draft.columns = attribute.config.columns.map(column => ({
        code: column.code,
        label: column.label,
        kind: column.kind,
        required: column.required,
        unit: column.unit ?? '',
        min: column.min ?? null,
        max: column.max ?? null,
        maxLength: column.max_length ?? null,
        pattern: column.pattern ?? '',
        options: (column.options ?? [])
          .map(option =>
            option.label === option.code ? option.code : `${option.code}=${option.label}`
          )
          .join(', '),
        saved: true
      }));
      break;
    case 'entity_reference':
      draft.entityTypes = attribute.config.entity_types;
      draft.multiple = attribute.config.multiple;
      break;
  }
  return draft;
};

/** The first unit of a family, for when the family changes. */
export const defaultUnitFor = (family: string) =>
  isMeasurementFamily(family) ? (unitsInFamily(family)[0] ?? '') : '';

const severityOf = (draft: Draft) => (draft.severity === 'warning' ? { severity: 'warning' } : {});
const uniqueOf = (draft: Draft) => (draft.unique ? { unique: true } : {});

export const configFrom = (draft: Draft): Record<string, unknown> => {
  switch (draft.type) {
    case 'text':
      return {
        ...(draft.minLength === null ? {} : { min_length: draft.minLength }),
        ...(draft.maxLength === null ? {} : { max_length: draft.maxLength }),
        ...(draft.pattern === '' ? {} : { pattern: draft.pattern }),
        ...(draft.pattern === '' || draft.patternMessage === ''
          ? {}
          : { pattern_message: draft.patternMessage }),
        ...(draft.format === '' ? {} : { format: draft.format }),
        ...uniqueOf(draft),
        ...severityOf(draft)
      };
    case 'rich_text':
      return {
        ...(draft.minLength === null ? {} : { min_length: draft.minLength }),
        ...(draft.maxLength === null ? {} : { max_length: draft.maxLength }),
        ...severityOf(draft)
      };
    case 'number':
      return {
        decimals: draft.decimals,
        ...(draft.min === null ? {} : { min: draft.min }),
        ...(draft.max === null ? {} : { max: draft.max }),
        ...uniqueOf(draft),
        ...severityOf(draft)
      };
    case 'measurement':
      return {
        family: draft.family,
        default_unit: draft.unit,
        ...(draft.min === null ? {} : { min: draft.min }),
        ...(draft.max === null ? {} : { max: draft.max }),
        ...(draft.measurementDecimals === null ? {} : { decimals: draft.measurementDecimals }),
        ...severityOf(draft)
      };
    case 'select':
      return {
        options: draft.options.map(({ code, label, retired }) => ({
          code,
          label,
          retired
        }))
      };
    case 'multi_select':
      return {
        options: draft.options.map(({ code, label, retired }) => ({
          code,
          label,
          retired
        })),
        ...(draft.minItems === null ? {} : { min_items: draft.minItems }),
        ...(draft.maxItems === null ? {} : { max_items: draft.maxItems }),
        ...severityOf(draft)
      };
    case 'date':
      return {
        ...(draft.dateMin === '' ? {} : { min: draft.dateMin }),
        ...(draft.dateMax === '' ? {} : { max: draft.dateMax }),
        ...(draft.notInPast ? { not_in_past: true } : {}),
        ...severityOf(draft)
      };
    case 'price': {
      const currencies = draft.currencies
        .split(/[\s,]+/)
        .map(currency => currency.trim().toUpperCase())
        .filter(Boolean);
      return {
        ...(currencies.length === 0 ? {} : { currencies }),
        ...(draft.min === null ? {} : { min: draft.min }),
        ...(draft.max === null ? {} : { max: draft.max }),
        ...severityOf(draft)
      };
    }
    case 'table':
      return {
        columns: draft.columns.map(column => {
          const numeric = column.kind === 'integer' || column.kind === 'decimal';
          return {
            code: column.code,
            label: column.label,
            kind: column.kind,
            required: column.required,
            ...(column.unit === '' ? {} : { unit: column.unit }),
            ...(column.kind === 'select' ? { options: parseColumnOptions(column.options) } : {}),
            ...(numeric && column.min !== null ? { min: column.min } : {}),
            ...(numeric && column.max !== null ? { max: column.max } : {}),
            ...(column.kind === 'text' && column.maxLength !== null
              ? { max_length: column.maxLength }
              : {}),
            ...(column.kind === 'text' && column.pattern !== '' ? { pattern: column.pattern } : {})
          };
        }),
        ...severityOf(draft)
      };
    case 'entity_reference':
      return { entity_types: draft.entityTypes, multiple: draft.multiple };
    default:
      return {};
  }
};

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
        ? 'Its own'
        : group
          ? `From the group ${group.label}`
          : 'The default',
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
