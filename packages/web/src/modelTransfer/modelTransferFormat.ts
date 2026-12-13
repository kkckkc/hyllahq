import type { ModelChange, ModelDocument } from '@hyllahq/api-types/modelTransferContract';

export const SECTION_LABELS: Record<ModelChange['section'], string> = {
  catalogs: 'Catalogs',
  locales: 'Languages',
  attribute_groups: 'Attribute groups',
  attributes: 'Attributes',
  entity_types: 'Entity types',
  families: 'Families',
  variant_definitions: 'Variant levels',
  category_trees: 'Category trees',
  categories: 'Categories',
  channels: 'Channels',
  relation_types: 'Relation types',
  asset_roles: 'Asset roles',
  quality_criteria: 'Quality criteria',
  ignored_words: 'Ignored words',
  import_sources: 'Import sources',
  roles: 'Roles'
};

/** The changes of each section, in the order the report lists the sections. */
export const bySection = (changes: readonly ModelChange[]) => [
  ...Map.groupBy(changes, change => change.section)
];

/** How many changes of each kind there are; removals count only when they are to be done. */
export const countChanges = (changes: readonly ModelChange[], remove: boolean) => {
  const count = (action: ModelChange['action']) =>
    changes.filter(change => change.action === action).length;
  return {
    added: count('add'),
    changed: count('change'),
    removed: count('remove'),
    toApply: changes.filter(change => change.action !== 'remove' || remove).length
  };
};

/** The document in a file; the server checks its contents. */
export const parseModelFile = (text: string): ModelDocument => {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error('The file is not JSON');
  }
  if ((value as { format?: unknown } | null)?.format !== 'hyllahq.model') {
    throw new Error('The file is not a model exported from HyllaHQ');
  }
  return value as ModelDocument;
};
