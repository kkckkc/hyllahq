import type { CatalogDb } from '../catalogs/db/catalogsDatabase';
import type { CategoryDb } from '../categories/db/categoriesDatabase';
import { applicableMapping, overridesFor } from '@hyllahq/api-types/channelMappings';
import {
  MODEL_FORMAT,
  MODEL_VERSION,
  type ModelDocument,
  type ModelItem
} from '@hyllahq/api-types/modelTransferContract';
import type { DatabaseAdapter } from '../../db/database';
import type { ScopeDb } from '../attributes/db/attributesDatabase';
import type { FamilyDb, GroupLinkDb } from '../entities/db/entitiesDatabase';
import type { AssetRequirementDb, RequirementDb } from '../requirements/db/requirementsDatabase';
import { canonicalize, itemKeys } from './diffModel';
import { filterToCodes, catalogFilterToCodes, recordFilterToCodes } from './filterCodes';

const byId = <T extends { id: string }>(rows: readonly T[]) =>
  new Map(rows.map(row => [row.id, row]));

const groupedByOwner = (links: readonly GroupLinkDb[]) => {
  const map = new Map<string, string[]>();
  for (const { owner_id, group_id } of links) {
    map.set(owner_id, [...(map.get(owner_id) ?? []), group_id]);
  }
  return map;
};

/** The quality criteria as a document names them, in the order the document lists them. */
export const criterionItems = async (
  db: DatabaseAdapter,
  workspace: string,
  codes: { typeCode: (id: string) => string; attributeCode: (id: string) => string }
) =>
  (await db.quality.listCriteria(workspace))
    .map(criterion => {
      const { attribute_id, attribute_ids, ...config } = criterion.config as {
        attribute_id?: string;
        attribute_ids?: string[];
      };
      const item: ModelItem<'quality_criteria'> = {
        entity_type: codes.typeCode(criterion.entity_type_id),
        kind: criterion.kind,
        channel: criterion.channel === '' ? null : criterion.channel,
        weight: criterion.weight,
        config: {
          ...config,
          ...(attribute_id === undefined ? {} : { attribute: codes.attributeCode(attribute_id) }),
          ...(attribute_ids === undefined
            ? {}
            : { attributes: attribute_ids.map(codes.attributeCode).sort() })
        }
      };
      return { id: criterion.id, item };
    })
    // The order the canonical document has, which numbers criteria that judge the same
    .sort((a, b) => {
      const [left, right] = [itemKeys.quality_criteria(a.item), itemKeys.quality_criteria(b.item)];
      return left < right ? -1 : left > right ? 1 : 0;
    });

/**
 * The configuration of a workspace with everything named by code, in a canonical order. Roles are
 * only included when asked for, as reading them takes its own right.
 */
export const exportModel = async (
  db: DatabaseAdapter,
  workspace: string,
  { roles }: { roles: boolean }
): Promise<ModelDocument> => {
  const catalogs = await db.catalogs.listCatalogs(workspace);
  const locales = await db.locales.listLocales(workspace);
  const groups = await db.attributes.listGroups(workspace);
  const attributes = await db.attributes.listAttributes(workspace, true);
  const memberships = await db.attributes.listMemberships(workspace);
  const types = await db.entities.listEntityTypes(workspace);
  const typeGroups = groupedByOwner(await db.entities.listEntityTypeGroups(workspace));
  const identifierTypes = Map.groupBy(
    await db.entities.listIdentifierTypes(workspace),
    identifierType => identifierType.entity_type_id
  );
  const primaryIdentifiers = new Map(
    (await db.entities.listPrimaryIdentifiers(workspace)).map(one => [
      one.entity_type_id,
      one.identifier
    ])
  );
  const titleAttributes = new Map(
    (await db.entities.listTitleAttributes(workspace)).map(one => [
      one.entity_type_id,
      one.attribute_id
    ])
  );
  const hiddenAttributes = Map.groupBy(
    await db.entities.listHiddenAttributes(workspace),
    row => row.entity_type_id
  );
  const familyHidden = Map.groupBy(
    await db.entities.listFamilyHiddenAttributes(workspace),
    row => row.family_id
  );
  const families: FamilyDb[] = await db.entities.listFamilies(workspace);
  const familyGroups = groupedByOwner(await db.entities.listFamilyGroups(workspace));
  const requirements = await db.requirements.listRequirements(workspace);
  const assetRequirements = await db.requirements.listAssetRequirements(workspace);
  const definitions = await db.variants.listDefinitions(workspace);
  const trees = await db.categories.listTrees(workspace);
  const channels = await db.locales.listChannels(workspace);

  const groupById = byId(groups);
  const attributeById = byId(attributes);
  const attributeTypes = new Map(attributes.map(attribute => [attribute.id, attribute.type]));
  const localeCodes = new Set(locales.map(locale => locale.code));
  const typeById = byId(types);
  const familyById = byId(families);

  // Codes are what carries over; a reference to something that is gone is left as its id
  const groupCode = (id: string) => groupById.get(id)?.code ?? id;
  const attributeCode = (id: string) => attributeById.get(id)?.code ?? id;
  const typeCode = (id: string) => typeById.get(id)?.code ?? id;
  const familyRef = (id: string) => {
    const family = familyById.get(id);
    return { entity_type: typeCode(family?.entity_type_id ?? ''), code: family?.code ?? id };
  };

  const ruleCodes = { attribute: attributeCode, family: (id: string) => familyRef(id).code };

  const scopeOf = ({ scope_kind, scope_id }: ScopeDb): ModelItem<'attributes'>['scope'] => {
    if (scope_kind === 'global') return { kind: 'global' };
    if (scope_kind === 'entity_type') return { kind: 'entity_type', code: typeCode(scope_id!) };
    if (scope_kind === 'family') return { kind: 'family', ...familyRef(scope_id!) };
    return { kind: 'plugin', code: scope_id! };
  };

  const primaryIdentifier = (typeId: string): ModelItem<'entity_types'>['primary_identifier'] => {
    const identifier = primaryIdentifiers.get(typeId);
    if (!identifier) return null;
    return identifier.kind === 'attribute'
      ? { kind: 'attribute', attribute: attributeCode(identifier.attribute_id) }
      : identifier;
  };

  const titleAttribute = (typeId: string) => {
    const id = titleAttributes.get(typeId);
    return id === undefined ? null : attributeCode(id);
  };

  const requirementsOf = (kind: RequirementDb['owner_kind'], owner: string) =>
    requirements
      .filter(row => row.owner_kind === kind && row.owner_id === owner)
      .map(row => ({ channel: row.channel, attribute: attributeCode(row.attribute_id) }));

  const assetRequirementsOf = (kind: AssetRequirementDb['owner_kind'], owner: string) =>
    assetRequirements
      .filter(row => row.owner_kind === kind && row.owner_id === owner)
      .map(({ channel, role_code, kind, min_count, blocking }) => ({
        channel,
        role_code,
        kind,
        min_count,
        blocking
      }));

  /** Names what conditions on the records of a type refer to */
  const codesFor = (entityTypeId: string) => ({
    attribute: attributeCode,
    // The code of a family of another type could be that of one of this type
    family: (id: string) =>
      familyById.get(id)?.entity_type_id === entityTypeId ? familyRef(id).code : id
  });

  const criteriaOf = (rule: CategoryDb['rule']): ModelItem<'categories'>['criteria'] =>
    rule && {
      entity_type: typeCode(rule.entity_type_id),
      applies_to: rule.applies_to,
      record_filter: recordFilterToCodes(rule.record_filter, codesFor(rule.entity_type_id))
    };

  const categories: ModelItem<'categories'>[] = [];
  const categoryById = new Map<string, CategoryDb>();
  for (const tree of trees) {
    const rows = await db.categories.listCategories(workspace, tree.code);
    for (const row of rows) categoryById.set(row.id, row);
    // An imported taxonomy is not carried over: it is imported again from the channel's file
    if (tree.source !== null) continue;
    const codes = new Map(rows.map(row => [row.id, row.code]));
    categories.push(
      ...rows.map(row => ({
        tree: tree.code,
        code: row.code,
        parent: row.parent_id === null ? null : (codes.get(row.parent_id) ?? null),
        label: row.label,
        sort_order: row.sort_order,
        criteria: criteriaOf(row.rule)
      }))
    );
  }

  const categoryMappings = (await db.categories.listMappings(workspace)).map(mapping => {
    const source = categoryById.get(mapping.category_id)!;
    return {
      tree: source.tree_code,
      category: source.code,
      target_tree: mapping.target_tree_code,
      target: categoryById.get(mapping.target_category_id)!.external_id!
    };
  });

  const navigationMappings: ModelItem<'navigation_mappings'>[] = [
    ...Map.groupBy(await db.categories.listNavigationMappings(workspace), mapping =>
      JSON.stringify([mapping.category_id, mapping.target_tree_code])
    ).values()
  ].map(mappings => {
    const source = categoryById.get(mappings[0]!.category_id)!;
    return {
      tree: source.tree_code,
      category: source.code,
      target_tree: mappings[0]!.target_tree_code,
      targets: mappings.map(mapping => categoryById.get(mapping.target_category_id)!.code)
    };
  });

  /** The conditions of a catalog or channel. */
  const typedCriteriaOf = (criteria: CatalogDb['criteria'] | undefined) =>
    criteria?.map(({ entity_type_id, record_filter }) => ({
      entity_type: typeCode(entity_type_id),
      record_filter: catalogFilterToCodes(record_filter, {
        ...codesFor(entity_type_id),
        category: id => {
          const category = categoryById.get(id);
          // One that is gone is not found in the target either
          return { tree: category?.tree_code ?? '', code: category?.code ?? id };
        }
      })
    })) ?? null;

  const channelItems: ModelItem<'channels'>[] = [];
  for (const channel of channels) {
    const assets = await db.assetDelivery.getChannelConfig(workspace, channel.code);
    channelItems.push({
      code: channel.code,
      label: channel.label,
      catalog: channel.catalog_code,
      criteria: typedCriteriaOf(channel.criteria),
      // What it follows comes with the catalog
      locales: channel.locales_from === 'catalog' ? null : channel.locale_codes,
      category_trees: channel.category_trees.map(link => ({
        tree: link.tree_code,
        role: link.role
      })),
      requires_category: channel.requires_category ?? false,
      syndication_level: channel.syndication_level,
      currencies: channel.currencies_from === 'catalog' ? null : channel.currency_codes,
      // Without settings the attribute can no longer take, which an import would refuse
      mappings: channel.attribute_mappings.map(mapping => {
        const { attribute_id, ...settings } = applicableMapping(
          mapping,
          attributeTypes.get(mapping.attribute_id) ?? '',
          localeCodes
        );
        return { attribute: attributeCode(attribute_id), ...settings };
      }),
      content_generation: channel.content_generation ?? null,
      templates: channel.templates.map(template => ({
        ...template,
        locale_templates: overridesFor(template.locale_templates, localeCodes)
      })),
      assets: {
        video: assets.video,
        document: assets.document,
        renditions: assets.renditions,
        rules: assets.rules.map(rule => ({
          id: rule.id,
          type: rule.type,
          role: rule.role_code,
          count: rule.count
        }))
      }
    });
  }

  const importSources = (await db.importSources.listSources(workspace)).map(source => ({
    code: source.code,
    name: source.name,
    match: { column: source.match_column, system: source.match_system },
    columns: source.columns.map(column =>
      'attribute_id' in column
        ? (({ attribute_id, ...rest }) => ({ ...rest, attribute: attributeCode(attribute_id) }))(
            column
          )
        : column
    ),
    create: source.create_spec && {
      entity_type: typeCode(source.create_spec.entity_type_id),
      family: familyRef(source.create_spec.family_id).code,
      catalogs: source.create_spec.catalog_codes
    }
  }));

  return canonicalize({
    format: MODEL_FORMAT,
    version: MODEL_VERSION,
    catalogs: catalogs.map(({ code, label, criteria, ...market }) => ({
      code,
      label,
      country: market.country,
      size_system: market.size_system,
      locales: market.locale_codes,
      currencies: market.currency_codes,
      criteria: typedCriteriaOf(criteria)
    })),
    locales: locales.map(
      ({ code, label, fallback_code, enabled, review_translations, is_model_language }) => ({
        code,
        label,
        fallback_code,
        enabled,
        review_translations,
        is_model_language
      })
    ),
    attribute_groups: groups.map(group => ({
      code: group.code,
      label: group.label,
      labels: group.labels,
      scope: scopeOf(group),
      sort_order: group.sort_order,
      sources: group.sources
    })),
    attributes: attributes.map(attribute => ({
      code: attribute.code,
      label: attribute.label,
      labels: attribute.labels,
      description: attribute.description,
      type: attribute.type,
      config: attribute.config,
      scope: scopeOf(attribute),
      localizable: attribute.localizable,
      scopable: attribute.scopable,
      key_attribute: attribute.key_attribute,
      overridable: attribute.overridable,
      sources: attribute.sources,
      sort_order: attribute.sort_order,
      archived: attribute.archived,
      groups: memberships
        .filter(membership => membership.attribute_id === attribute.id)
        .map(membership => groupCode(membership.group_id))
    })),
    entity_types: types.map(type => ({
      code: type.code,
      label: type.label,
      labels: type.labels,
      icon: type.icon,
      sort_order: type.sort_order,
      plugin: type.plugin,
      asset_roles: type.asset_roles,
      can_be_categorized: type.can_be_categorized,
      base_groups: (typeGroups.get(type.id) ?? []).map(groupCode),
      identifier_types: (identifierTypes.get(type.id) ?? []).map(({ code, label, format }) => ({
        code,
        label,
        format
      })),
      primary_identifier: primaryIdentifier(type.id),
      title_attribute: titleAttribute(type.id),
      hidden_attributes: (hiddenAttributes.get(type.id) ?? []).map(row =>
        attributeCode(row.attribute_id)
      ),
      requirements: requirementsOf('entity_type', type.id),
      asset_requirements: assetRequirementsOf('entity_type', type.id)
    })),
    families: families.map(family => ({
      entity_type: typeCode(family.entity_type_id),
      code: family.code,
      label: family.label,
      labels: family.labels,
      sort_order: family.sort_order,
      groups: (familyGroups.get(family.id) ?? []).map(groupCode),
      hidden_attributes: (familyHidden.get(family.id) ?? []).map(row =>
        attributeCode(row.attribute_id)
      ),
      requirements: requirementsOf('family', family.id),
      asset_requirements: assetRequirementsOf('family', family.id)
    })),
    variant_definitions: definitions.map(definition => ({
      entity_type: familyRef(definition.family_id).entity_type,
      family: familyRef(definition.family_id).code,
      code: definition.code,
      label: definition.label,
      levels: definition.levels.map(level => ({
        axes: level.axes.map(attributeCode),
        attributes: level.attributes.map(attributeCode)
      }))
    })),
    category_trees: trees.map(tree => ({
      code: tree.code,
      label: tree.label,
      kind: tree.kind,
      catalog: tree.catalog_code,
      source: tree.source
    })),
    categories,
    category_mappings: categoryMappings,
    navigation_mappings: navigationMappings,
    channels: channelItems,
    relation_types: (await db.relations.listTypes(workspace)).map(
      ({ workspace_id: _workspace, created_at: _created, ...type }) => type
    ),
    asset_roles: (await db.assetLinks.listRoles(workspace)).map(
      ({ workspace_id: _workspace, created_at: _created, ...role }) => role
    ),
    quality_criteria: (await criterionItems(db, workspace, { typeCode, attributeCode })).map(
      criterion => criterion.item
    ),
    ignored_words: (await db.quality.listIgnoredWords(workspace)).map(({ locale, word }) => ({
      locale,
      word
    })),
    // Drafts stay where they are written, as they can be unfinished
    rules: (await db.rules.listRules(workspace)).flatMap(
      ({
        code,
        name,
        status,
        entity_type_id,
        definition: { record_filter, check, actions, catalogs = [], ...scopes }
      }) =>
        status === 'draft'
          ? []
          : [
              {
                code,
                entity_type: typeCode(entity_type_id),
                name,
                enabled: status === 'active',
                status,
                record_filter: filterToCodes(record_filter, ruleCodes),
                ...(check && {
                  check: { ...check, requirement: filterToCodes(check.requirement, ruleCodes) }
                }),
                ...scopes,
                ...(check ? {} : { catalogs }),
                actions: actions.map(({ attribute_id, ...action }) => ({
                  ...(action.kind === 'copy' || action.kind === 'map'
                    ? {
                        ...action,
                        // Absent scopes stay absent: the copy then follows the one written
                        from: {
                          attribute: attributeCode(action.from.attribute_id),
                          locale: action.from.locale,
                          channel: action.from.channel
                        }
                      }
                    : action),
                  attribute: attributeCode(attribute_id)
                }))
              }
            ]
    ),
    import_sources: importSources,
    ...(roles
      ? {
          roles: (await db.workspaces.listRoles(workspace))
            .filter(role => !role.is_system)
            .map(({ label, description, capabilities }) => ({
              label,
              description,
              capabilities
            }))
        }
      : {})
  } as ModelDocument);
};
