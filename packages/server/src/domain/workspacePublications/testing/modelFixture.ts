import {
  MODEL_FORMAT,
  MODEL_VERSION,
  type ModelDocument,
  type ModelItem
} from '@hyllahq/api-types/modelTransferContract';

export const model = (sections: Partial<ModelDocument>): ModelDocument => ({
  format: MODEL_FORMAT,
  version: MODEL_VERSION,
  ...sections
});

export const locale = (code: string, fallback: string | null = null): ModelItem<'locales'> => ({
  code,
  label: code,
  fallback_code: fallback,
  enabled: true
});

export const group = (code: string): ModelItem<'attribute_groups'> => ({
  code,
  label: code,
  scope: { kind: 'global' },
  sort_order: 0,
  sources: null
});

export const attribute = (
  code: string,
  groups: string[],
  type = 'text',
  config: Record<string, unknown> = {}
): ModelItem<'attributes'> => ({
  code,
  label: code,
  description: '',
  type,
  config,
  scope: { kind: 'global' },
  localizable: false,
  scopable: false,
  key_attribute: false,
  overridable: false,
  sources: null,
  sort_order: 0,
  archived: false,
  groups
});

export const type = (code: string, base_groups: string[] = []): ModelItem<'entity_types'> => ({
  code,
  label: code,
  icon: null,
  sort_order: 0,
  plugin: null,
  asset_roles: null,
  base_groups,
  requirements: []
});

export const family = (
  entity_type: string,
  code: string,
  groups: string[] = []
): ModelItem<'families'> => ({
  entity_type,
  code,
  label: code,
  sort_order: 0,
  groups,
  requirements: []
});

export const assetRole = (
  code: string,
  demote_to: string | null = null
): ModelItem<'asset_roles'> => ({
  code,
  label: code,
  kinds: ['image'],
  single: demote_to !== null,
  demote_to,
  alt_required: false,
  sort_order: 0
});

export const relationType = (
  code: string,
  source_entity_types: string[] = [],
  target_entity_types: string[] = []
): ModelItem<'relation_types'> => ({
  code,
  label: code,
  source_label: code,
  target_label: code,
  source_entity_types,
  target_entity_types,
  fields: [],
  unique_endpoint_pair: false,
  acyclic: false,
  sort_order: 0
});
