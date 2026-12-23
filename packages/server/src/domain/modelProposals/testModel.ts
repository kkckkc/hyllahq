import type { ModelDocument, ModelItem } from '@hyllahq/api-types/modelTransferContract';
import type { ModelAnswer } from './llmModeller';

export const testAttribute = (
  code: string,
  overrides: Partial<ModelItem<'attributes'>> = {}
): ModelItem<'attributes'> => ({
  code,
  label: code,
  description: '',
  type: 'text',
  config: {},
  scope: { kind: 'global' },
  localizable: false,
  scopable: false,
  key_attribute: false,
  overridable: false,
  sources: null,
  sort_order: 0,
  archived: false,
  groups: [],
  ...overrides
});

/** A workspace with products that have a name, and a type that a plugin added. */
export const testModel = (): ModelDocument => ({
  format: 'hyllahq.model',
  version: 1,
  locales: [
    { code: 'en', label: 'English', fallback_code: null, enabled: true },
    { code: 'sv', label: 'Swedish', fallback_code: 'en', enabled: true }
  ],
  attribute_groups: [
    { code: 'basics', label: 'Basics', scope: { kind: 'global' }, sort_order: 4, sources: null }
  ],
  attributes: [
    testAttribute('name', { groups: ['basics'], localizable: true, key_attribute: true }),
    testAttribute('retired', { archived: true })
  ],
  entity_types: [
    {
      code: 'product',
      label: 'Product',
      icon: null,
      sort_order: 2,
      plugin: null,
      asset_roles: null,
      can_be_categorized: false,
      base_groups: ['basics'],
      identifier_types: [],
      requirements: []
    },
    {
      code: 'dpp.passport',
      label: 'Passport',
      icon: null,
      sort_order: 3,
      plugin: 'dpp',
      asset_roles: null,
      can_be_categorized: false,
      base_groups: [],
      identifier_types: [],
      requirements: []
    }
  ],
  families: [
    {
      entity_type: 'product',
      code: 'default',
      label: 'Product',
      sort_order: 0,
      groups: [],
      requirements: []
    }
  ],
  import_sources: []
});

export const testAnswer = (overrides: Partial<ModelAnswer> = {}): ModelAnswer => ({
  entity_types: [{ code: 'product', label: 'Product', reference: false }],
  families: [],
  groups: [{ code: 'details', label: 'Details', entity_type: 'product', families: [] }],
  attributes: [],
  columns: [],
  main: { entity_type: 'product' },
  notes: [],
  ...overrides
});

export const proposed = (
  code: string,
  type: ModelAnswer['attributes'][number]['type'],
  overrides: Partial<ModelAnswer['attributes'][number]> = {}
): ModelAnswer['attributes'][number] => ({
  code,
  label: code,
  description: '',
  type,
  localizable: false,
  title: false,
  groups: ['details'],
  currencies: [],
  multiple: false,
  ...overrides
});
