import { t } from '../i18n/i18n';
import type { ModelChange, ModelDocument } from '@hyllahq/api-types/modelTransferContract';

export const SECTION_LABELS: Record<ModelChange['section'], string> = {
  get catalogs() {
    return t('common.catalogs');
  },
  get locales() {
    return t('common.languages');
  },
  get attribute_groups() {
    return t('common.attributeGroups');
  },
  get attributes() {
    return t('common.attributes');
  },
  get entity_types() {
    return t('common.entityTypes');
  },
  get families() {
    return t('modelTransfer.families');
  },
  get variant_definitions() {
    return t('modelTransfer.variantLevels');
  },
  get category_trees() {
    return t('common.categoryTrees');
  },
  get categories() {
    return t('common.categories');
  },
  get category_mappings() {
    return t('audit.categoryMappings');
  },
  get navigation_mappings() {
    return t('categories.navigationMappings');
  },
  get channels() {
    return t('common.channels');
  },
  get relation_types() {
    return t('common.relationTypes');
  },
  get asset_roles() {
    return t('common.assetRoles');
  },
  get quality_criteria() {
    return t('modelTransfer.qualityCriteria');
  },
  get ignored_words() {
    return t('modelTransfer.ignoredWords');
  },
  get rules() {
    return t('attributes.rules');
  },
  get import_sources() {
    return t('common.importSources');
  },
  get roles() {
    return t('common.roles');
  }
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
    throw new Error(t('modelTransfer.notJson'));
  }
  if ((value as { format?: unknown } | null)?.format !== 'hyllahq.model') {
    throw new Error(t('modelTransfer.notAModel'));
  }
  return value as ModelDocument;
};
