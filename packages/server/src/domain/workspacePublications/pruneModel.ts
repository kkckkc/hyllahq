import {
  MODEL_FORMAT,
  MODEL_VERSION,
  type ModelDocument,
  type ModelItem
} from '@hyllahq/api-types/modelTransferContract';

export type ModelNeeds = {
  /** The families of the records, as `type/family` */
  families: ReadonlySet<string>;
  /** The variant definitions of the records, as `type/family/definition` */
  definitions: ReadonlySet<string>;
  /** The locales of the values, alt texts and files */
  locales: ReadonlySet<string>;
  /** The asset roles of the links */
  roles: ReadonlySet<string>;
  /** The relation types between the records */
  relationTypes: ReadonlySet<string>;
};

type Scope = ModelItem<'attributes'>['scope'];

const familyKey = (family: { entity_type: string; code: string }) =>
  `${family.entity_type}/${family.code}`;

/**
 * The part of a model that records of the families need: their types, groups and attributes, the
 * types those attributes refer to, the variant definitions, the locales with their fallbacks, and
 * the asset roles and relation types that are used.
 * Source precedence and requirements are left out: they are for the receiving workspace to set.
 */
export const pruneModel = (document: ModelDocument, needs: ModelNeeds): ModelDocument => {
  const typeItems = document.entity_types ?? [];
  const familyItems = document.families ?? [];
  const definitions = (document.variant_definitions ?? []).filter(item =>
    needs.definitions.has(`${item.entity_type}/${item.family}/${item.code}`)
  );
  const axes = new Set(definitions.flatMap(item => item.levels.flatMap(level => level.axes)));
  // An archived attribute still tells variants apart
  const usable = (document.attributes ?? []).filter(
    attribute => !attribute.archived || axes.has(attribute.code)
  );

  const types = new Set(
    familyItems.filter(item => needs.families.has(familyKey(item))).map(item => item.entity_type)
  );
  // A set also visits what is added to it while it is iterated
  const groups = new Set<string>();
  const attributes = new Set<string>();
  const families = new Set(needs.families);
  for (const type of types) {
    families.add(`${type}/default`);
    for (const code of typeItems.find(item => item.code === type)?.base_groups ?? []) {
      groups.add(code);
    }
    for (const family of familyItems) {
      if (family.entity_type === type && families.has(familyKey(family))) {
        for (const code of family.groups) groups.add(code);
      }
    }
    for (const attribute of usable) {
      if (attributes.has(attribute.code) || !attribute.groups.some(code => groups.has(code))) {
        continue;
      }
      attributes.add(attribute.code);
      if (attribute.type === 'entity_reference') {
        for (const code of (attribute.config as { entity_types?: string[] }).entity_types ?? []) {
          types.add(code);
        }
      }
    }
  }

  const localeItems = new Map((document.locales ?? []).map(item => [item.code, item]));
  const locales = new Set(needs.locales);
  for (const code of locales) {
    const fallback = localeItems.get(code)?.fallback_code;
    if (fallback) locales.add(fallback);
  }

  const roleItems = document.asset_roles ?? [];
  // With the roles that links are demoted to. A set also visits what is added to it meanwhile
  const roles = new Set(needs.roles);
  for (const code of roles) {
    const demoteTo = roleItems.find(item => item.code === code)?.demote_to;
    if (demoteTo) roles.add(demoteTo);
  }

  /** What was local to a family or type that stays behind is global in what is published. */
  const scopeOf = (scope: Scope): Scope => {
    if (scope.kind === 'family' && !families.has(familyKey(scope))) return { kind: 'global' };
    if (scope.kind === 'entity_type' && !types.has(scope.code)) return { kind: 'global' };
    return scope;
  };

  /** Names in the languages that are published along. */
  const labelsOf = ({ labels }: { labels?: Record<string, string> | undefined }) =>
    labels && {
      labels: Object.fromEntries(Object.entries(labels).filter(([code]) => locales.has(code)))
    };

  return {
    format: MODEL_FORMAT,
    version: MODEL_VERSION,
    locales: [...localeItems.values()].filter(item => locales.has(item.code)),
    asset_roles: roleItems.filter(item => roles.has(item.code)),
    // No entity types means any, which narrowing keeps
    relation_types: (document.relation_types ?? [])
      .filter(item => needs.relationTypes.has(item.code))
      .map(item => ({
        ...item,
        source_entity_types: item.source_entity_types.filter(code => types.has(code)),
        target_entity_types: item.target_entity_types.filter(code => types.has(code))
      })),
    attribute_groups: (document.attribute_groups ?? [])
      .filter(item => groups.has(item.code))
      .map(item => ({
        ...item,
        ...labelsOf(item),
        scope: scopeOf(item.scope),
        sources: null
      })),
    attributes: usable
      .filter(item => attributes.has(item.code))
      .map(item => ({
        ...item,
        ...labelsOf(item),
        scope: scopeOf(item.scope),
        sources: null,
        archived: false,
        groups: item.groups.filter(code => groups.has(code))
      })),
    entity_types: typeItems
      .filter(item => types.has(item.code))
      .map(item => ({
        ...item,
        ...labelsOf(item),
        // Only with the roles that are published along
        ...(item.asset_roles && {
          asset_roles: item.asset_roles.filter(({ role }) => roles.has(role))
        }),
        ...(item.hidden_attributes && {
          hidden_attributes: item.hidden_attributes.filter(code => attributes.has(code))
        }),
        requirements: []
      })),
    families: familyItems
      .filter(item => types.has(item.entity_type) && families.has(familyKey(item)))
      .map(item => ({
        ...item,
        ...labelsOf(item),
        ...(item.hidden_attributes && {
          hidden_attributes: item.hidden_attributes.filter(code => attributes.has(code))
        }),
        requirements: []
      })),
    variant_definitions: definitions.map(item => ({
      ...item,
      levels: item.levels.map(level => ({
        ...level,
        attributes: level.attributes.filter(code => attributes.has(code))
      }))
    }))
  };
};
