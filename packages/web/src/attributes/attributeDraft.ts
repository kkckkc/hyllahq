import type {
  Attribute,
  AttributeType,
  CreateAttribute
} from '@hyllahq/api-types/attributesContract';
import {
  isMeasurementFamily,
  type MeasurementFamily,
  unitsInFamily
} from '@hyllahq/api-types/measurementUnits';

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
  asset_reference: 'Asset reference'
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
  archived: boolean;
  maxLength: number | null;
  decimals: number;
  min: number | null;
  max: number | null;
  family: MeasurementFamily;
  unit: string;
  options: OptionDraft[];
  /** Comma separated, empty for any currency */
  currencies: string;
};

export const emptyDraft = (): Draft => ({
  type: 'text',
  code: '',
  label: '',
  description: '',
  groupIds: [],
  localizable: false,
  scopable: false,
  archived: false,
  maxLength: null,
  decimals: 0,
  min: null,
  max: null,
  family: 'length',
  unit: 'cm',
  options: [],
  currencies: ''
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
    archived: attribute.archived
  };

  switch (attribute.type) {
    case 'text':
      draft.maxLength = attribute.config.max_length ?? null;
      break;
    case 'number':
      draft.decimals = attribute.config.decimals;
      draft.min = attribute.config.min ?? null;
      draft.max = attribute.config.max ?? null;
      break;
    case 'measurement':
      draft.family = attribute.config.family;
      draft.unit = attribute.config.default_unit;
      break;
    case 'select':
    case 'multi_select':
      draft.options = attribute.config.options.map(option => ({ ...option, saved: true }));
      break;
    case 'price':
      draft.currencies = (attribute.config.currencies ?? []).join(', ');
      break;
  }
  return draft;
};

/** The first unit of a family, for when the family changes. */
export const defaultUnitFor = (family: string) =>
  isMeasurementFamily(family) ? (unitsInFamily(family)[0] ?? '') : '';

export const configFrom = (draft: Draft): Record<string, unknown> => {
  switch (draft.type) {
    case 'text':
      return draft.maxLength === null ? {} : { max_length: draft.maxLength };
    case 'number':
      return {
        decimals: draft.decimals,
        ...(draft.min === null ? {} : { min: draft.min }),
        ...(draft.max === null ? {} : { max: draft.max })
      };
    case 'measurement':
      return { family: draft.family, default_unit: draft.unit };
    case 'select':
    case 'multi_select':
      return {
        options: draft.options.map(({ code, label, retired }) => ({ code, label, retired }))
      };
    case 'price': {
      const currencies = draft.currencies
        .split(/[\s,]+/)
        .map(currency => currency.trim().toUpperCase())
        .filter(Boolean);
      return currencies.length === 0 ? {} : { currencies };
    }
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
    type: draft.type,
    config: configFrom(draft)
  }) as CreateAttribute;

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
