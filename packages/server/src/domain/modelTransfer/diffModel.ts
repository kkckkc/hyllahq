import { parseTemplate, placeholdersOf } from '@hyllahq/api-types/channelTemplate';
import {
  MODEL_SECTIONS,
  type ModelChange,
  type ModelDocument,
  type ModelCatalogCriterion,
  type ModelItem,
  type ModelSection
} from '@hyllahq/api-types/modelTransferContract';
import { isDeepStrictEqual } from 'node:util';
import { parseAttributeConfig } from '../attributes/attributeConfig';
import { catalogsKept } from '@hyllahq/api-types/ruleActionConversion';
import { filterOfOldItem, ruleActionsOfItem } from './filterCodes';

export type ModelProblem = { section: ModelSection; key: string; message: string };

export type PlannedChange = ModelChange & {
  /** The definitions that the confirmation must cover, including the values of changed fields. */
  before: AnyItem | null;
  after: AnyItem | null;
  /** Set when an import never does it, such as removing what cannot be removed */
  skip?: boolean;
};

type Keys = { [S in ModelSection]: (item: ModelItem<S>) => string };

/** What names an item within its section, the same in every workspace. */
export const itemKeys: Keys = {
  catalogs: item => item.code,
  locales: item => item.code,
  attribute_groups: item => item.code,
  attributes: item => item.code,
  entity_types: item => item.code,
  families: item => `${item.entity_type}/${item.code}`,
  variant_definitions: item => `${item.entity_type}/${item.family}/${item.code}`,
  category_trees: item => item.code,
  categories: item => `${item.tree}/${item.code}`,
  channels: item => item.code,
  category_mappings: item => `${item.tree}/${item.category}/${item.target_tree}`,
  navigation_mappings: item => `${item.tree}/${item.category}/${item.target_tree}`,
  relation_types: item => item.code,
  asset_roles: item => item.code,
  // Criteria have no code: what they judge tells them apart
  quality_criteria: item => {
    const config = item.config as { attribute?: string; role_code?: string };
    const subject =
      item.kind === 'text_length'
        ? config.attribute
        : item.kind === 'image_count'
          ? config.role_code
          : undefined;
    return `${item.entity_type}/${item.kind}/${item.channel ?? '*'}/${subject ?? '*'}`;
  },
  ignored_words: item => `${item.locale || '*'}/${item.word.toLowerCase()}`,
  rules: item => item.code,
  import_sources: item => item.code,
  roles: item => item.label
};

type AnyItem = Record<string, unknown>;

export const itemsOf = <S extends ModelSection>(document: ModelDocument, section: S) =>
  (document[section] ?? []) as ModelItem<S>[];

/** The items of a section by key; items that share a key, as criteria can, are numbered. */
export const keyed = <S extends ModelSection>(document: ModelDocument, section: S) => {
  const map = new Map<string, ModelItem<S>>();
  const keyOf = itemKeys[section] as (item: ModelItem<S>) => string;
  for (const item of itemsOf(document, section)) {
    const key = keyOf(item);
    let unique = key;
    for (let n = 2; map.has(unique); n++) unique = `${key}#${n}`;
    map.set(unique, item);
  }
  return map;
};

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const sorted = (values: readonly string[]) => [...new Set(values)].sort(compare);
const sortedBy = <T>(values: readonly T[], key: (value: T) => string) =>
  values.toSorted((a, b) => compare(key(a), key(b)));
const requirementKey = (r: { channel: string; attribute: string }) => `${r.channel}/${r.attribute}`;

const assetRequirementKey = (r: { channel: string; role_code: string; kind: string }) =>
  `${r.channel}/${r.role_code}/${r.kind}`;

const categoryRef = (ref: { tree: string; code: string }) => `${ref.tree}/${ref.code}`;

type RuleFilterItem = NonNullable<ModelItem<'rules'>['record_filter']>;

const withSortedFamilies = (filter: RuleFilterItem): RuleFilterItem => ({
  ...filter,
  conditions: filter.conditions.map(condition =>
    condition.field === 'family' ? { ...condition, values: sorted(condition.values) } : condition
  )
});

const canonicalCriteria = (criteria: readonly ModelCatalogCriterion[]): ModelCatalogCriterion[] =>
  sortedBy(criteria, one => one.entity_type).map(({ entity_type, record_filter }) => ({
    entity_type,
    record_filter: {
      ...record_filter,
      conditions: record_filter.conditions.map(
        condition =>
          (condition.field === 'category'
            ? { ...condition, values: sortedBy(condition.values, categoryRef) }
            : 'values' in condition
              ? { ...condition, values: sorted(condition.values) }
              : condition) as typeof condition
      )
    }
  }));

const withSortedLabels = <T extends { labels?: Record<string, string> | undefined }>(
  item: T
): T => ({
  ...item,
  ...(item.labels && {
    labels: Object.fromEntries(sortedBy(Object.entries(item.labels), ([locale]) => locale))
  })
});

/** Puts what is a set into one order, so that only real differences show. */
const canonicalItem: { [S in ModelSection]?: (item: ModelItem<S>) => ModelItem<S> } = {
  catalogs: item => ({
    ...item,
    ...(item.locales && { locales: sorted(item.locales) }),
    ...(item.currencies && { currencies: sorted(item.currencies) }),
    ...(item.criteria && { criteria: canonicalCriteria(item.criteria) })
  }),
  attribute_groups: withSortedLabels,
  attributes: item => {
    const parsed = parseAttributeConfig(item.type, item.config);
    return {
      ...withSortedLabels(item),
      config: 'config' in parsed ? parsed.config : item.config,
      groups: sorted(item.groups)
    };
  },
  entity_types: item => ({
    ...withSortedLabels(item),
    asset_roles:
      item.asset_roles &&
      sortedBy(item.asset_roles, entry => entry.role).map(({ role, kinds }) => ({
        role,
        kinds: kinds && (sorted(kinds) as typeof kinds)
      })),
    ...(item.identifier_types && {
      identifier_types: sortedBy(item.identifier_types, type => type.code)
    }),
    ...(item.hidden_attributes && { hidden_attributes: sorted(item.hidden_attributes) }),
    requirements: sortedBy(item.requirements, requirementKey),
    ...(item.asset_requirements && {
      asset_requirements: sortedBy(item.asset_requirements, assetRequirementKey)
    })
  }),
  families: item => ({
    ...withSortedLabels(item),
    ...(item.hidden_attributes && { hidden_attributes: sorted(item.hidden_attributes) }),
    requirements: sortedBy(item.requirements, requirementKey),
    ...(item.asset_requirements && {
      asset_requirements: sortedBy(item.asset_requirements, assetRequirementKey)
    })
  }),
  categories: item => ({
    ...item,
    ...(item.criteria && {
      criteria: {
        ...item.criteria,
        applies_to: item.criteria.applies_to ?? 'records',
        record_filter: {
          ...item.criteria.record_filter,
          conditions: item.criteria.record_filter.conditions.map(
            condition =>
              ('values' in condition
                ? { ...condition, values: sorted(condition.values) }
                : condition) as typeof condition
          )
        }
      }
    })
  }),
  navigation_mappings: item => ({ ...item, targets: sorted(item.targets) }),
  channels: item => ({
    ...item,
    ...(item.criteria && { criteria: canonicalCriteria(item.criteria) }),
    locales: item.locales && sorted(item.locales),
    currencies: item.currencies && sorted(item.currencies),
    category_trees: sortedBy(item.category_trees, link => `${link.tree}/${link.role}`),
    mappings: sortedBy(item.mappings, mapping => mapping.attribute),
    templates: sortedBy(item.templates, template => template.target_field)
  }),
  relation_types: item => ({
    ...item,
    source_entity_types: sorted(item.source_entity_types),
    target_entity_types: sorted(item.target_entity_types)
  }),
  asset_roles: item => ({ ...item, kinds: sorted(item.kinds) as typeof item.kinds }),
  quality_criteria: item => {
    const { attributes } = item.config as { attributes?: string[] };
    return attributes === undefined
      ? item
      : { ...item, config: { ...item.config, attributes: sorted(attributes) } };
  },
  rules: item => ({
    ...item,
    ...(item.families && { families: sorted(item.families) }),
    ...(item.record_filter && { record_filter: withSortedFamilies(item.record_filter) }),
    ...(item.check && {
      check: { ...item.check, requirement: withSortedFamilies(item.check.requirement) }
    }),
    ...(item.locales && { locales: sorted(item.locales) }),
    ...(item.channels && { channels: sorted(item.channels) }),
    ...(item.catalogs && { catalogs: sorted(item.catalogs) }),
    ...(item.target && {
      target: {
        ...item.target,
        locales: sorted(item.target.locales),
        channels: sorted(item.target.channels)
      }
    })
  }),
  import_sources: item => ({
    ...item,
    columns: item.columns.map(column =>
      'attribute' in column
        ? { ...column, locale: column.locale ?? '*', channel: column.channel ?? '*' }
        : column
    ),
    create: item.create && { ...item.create, catalogs: sorted(item.create.catalogs) }
  }),
  roles: item => ({ ...item, capabilities: sorted(item.capabilities) as typeof item.capabilities })
};

/** The document with sets and sections in a fixed order and without absent fields. */
export const canonicalize = (document: ModelDocument): ModelDocument => {
  const result: Record<string, unknown> = {
    format: document.format,
    version: document.version
  };
  for (const section of MODEL_SECTIONS) {
    if (document[section] === undefined) continue;
    const canonical = canonicalItem[section] as ((item: unknown) => unknown) | undefined;
    const keyOf = itemKeys[section] as (item: unknown) => string;
    result[section] = sortedBy(
      itemsOf(document, section).map(item => (canonical ? canonical(item) : item)),
      keyOf
    );
  }
  return JSON.parse(JSON.stringify(result)) as ModelDocument;
};

/** Items that the document names twice cannot both be imported. */
export const duplicates = (document: ModelDocument): ModelProblem[] =>
  MODEL_SECTIONS.filter(section => section !== 'quality_criteria').flatMap(section => {
    const keyOf = itemKeys[section] as (item: unknown) => string;
    const seen = new Set<string>();
    return itemsOf(document, section).flatMap(item => {
      const key = keyOf(item);
      if (!seen.has(key)) {
        seen.add(key);
        return [];
      }
      return [{ section, key, message: 'The document lists it more than once' }];
    });
  });

type Option = { code: string; label: string; retired: boolean };
type Column = { code: string; options?: Option[] };
type Config = { options?: Option[]; columns?: Column[] };

/**
 * Options of a select and columns of a table cannot be taken away. Those only in the target stay,
 * and options are retired when removal is asked for.
 */
const keepConfigParts = (current: Config, incoming: Config, remove: boolean) => {
  const kept: string[] = [];
  const merge = (before: Option[] = [], after: Option[] = []) => {
    const codes = new Set(after.map(option => option.code));
    const extra = before.filter(option => !codes.has(option.code));
    kept.push(...extra.filter(option => !(remove && option.retired)).map(option => option.code));
    return [...after, ...(remove ? extra.map(option => ({ ...option, retired: true })) : extra)];
  };
  const config: Config = { ...incoming };
  if (incoming.options) config.options = merge(current.options, incoming.options);
  if (incoming.columns) {
    const before = new Map((current.columns ?? []).map(column => [column.code, column]));
    const codes = new Set(incoming.columns.map(column => column.code));
    const extra = (current.columns ?? []).filter(column => !codes.has(column.code));
    kept.push(...extra.map(column => column.code));
    config.columns = [
      ...incoming.columns.map(column => {
        const options = before.get(column.code)?.options;
        return column.options && options
          ? { ...column, options: merge(options, column.options) }
          : column;
      }),
      ...extra
    ];
  }
  const note =
    kept.length === 0
      ? undefined
      : `Only in this workspace and ${remove && !incoming.columns ? 'retired' : 'kept'}: ${kept.join(', ')}`;
  return { config: config as Record<string, unknown>, note };
};

/**
 * Turns the incoming document into what the import aims for in this workspace: plugin items stay
 * as the plugin made them, options and columns are not lost, and unless removal is asked for,
 * items keep their links to what only this workspace has.
 */
export const reconcile = (current: ModelDocument, incoming: ModelDocument, remove: boolean) => {
  const problems: ModelProblem[] = [];
  const notes = new Map<string, string>();
  const result = structuredClone(incoming) as Record<string, unknown> & ModelDocument;

  const existing = {
    groups: keyed(current, 'attribute_groups'),
    attributes: keyed(current, 'attributes'),
    types: keyed(current, 'entity_types'),
    families: keyed(current, 'families')
  };

  /** What only this workspace has in a section the document carries. */
  const onlyHere = (section: ModelSection) => {
    if (remove || incoming[section] === undefined) return new Set<string>();
    const theirs = keyed(incoming, section);
    return new Set([...keyed(current, section).keys()].filter(key => !theirs.has(key)));
  };
  const local = {
    groups: onlyHere('attribute_groups'),
    attributes: onlyHere('attributes'),
    channels: onlyHere('channels'),
    locales: onlyHere('locales'),
    trees: onlyHere('category_trees'),
    assetRoles: onlyHere('asset_roles')
  };

  const needsPlugin = (section: ModelSection, key: string) => {
    problems.push({
      section,
      key,
      message: 'It comes from a plugin that this workspace does not have'
    });
  };

  // Documents exported before names had translations leave the model language of the target alone;
  // without one, the first locale that is added gets to be it
  const modelLanguage = (
    result.locales?.find(locale => locale.is_model_language) ??
    current.locales?.find(locale => locale.is_model_language)
  )?.code;
  /** Those documents leave the translations of names alone as well. */
  const labelsOf = (
    item: { labels?: Record<string, string> | undefined },
    mine: { labels?: Record<string, string> | undefined } | undefined
  ) => {
    const labels = item.labels ?? mine?.labels;
    if (labels === undefined) return {};
    return {
      labels: Object.fromEntries(Object.entries(labels).filter(([code]) => code !== modelLanguage))
    };
  };

  if (result.locales) {
    const mineByCode = keyed(current, 'locales');
    result.locales = result.locales.map(locale => ({
      ...locale,
      ...(modelLanguage !== undefined && { is_model_language: locale.code === modelLanguage }),
      // Documents exported before this was added leave the target's choice alone.
      review_translations:
        locale.review_translations ?? mineByCode.get(locale.code)?.review_translations ?? false
    }));
  }
  if (result.attribute_groups) {
    result.attribute_groups = result.attribute_groups.flatMap(group => {
      const mine = existing.groups.get(group.code);
      if (mine?.scope.kind === 'plugin') return [mine];
      if (group.scope.kind !== 'plugin') return [{ ...group, ...labelsOf(group, mine) }];
      needsPlugin('attribute_groups', group.code);
      return [];
    });
  }
  const pluginGroups = new Set(
    [...existing.groups.values()].filter(g => g.scope.kind === 'plugin').map(g => g.code)
  );

  if (result.attributes) {
    result.attributes = result.attributes.flatMap(attribute => {
      const mine = existing.attributes.get(attribute.code);
      const groups = [
        ...attribute.groups.filter(code => !pluginGroups.has(code)),
        ...(mine?.groups.filter(code => pluginGroups.has(code) || local.groups.has(code)) ?? [])
      ];
      if (mine?.scope.kind === 'plugin') return [{ ...mine, groups }];
      if (attribute.scope.kind === 'plugin') {
        needsPlugin('attributes', attribute.code);
        return [];
      }
      const labels = labelsOf(attribute, mine);
      if (!mine || mine.type !== attribute.type) return [{ ...attribute, ...labels, groups }];
      const { config, note } = keepConfigParts(
        mine.config as Config,
        attribute.config as Config,
        remove
      );
      if (note) notes.set(`attributes/${attribute.code}`, note);
      return [{ ...attribute, ...labels, config, groups }];
    });
  }

  const localRequirements = (
    mine: ModelItem<'entity_types'>['requirements'] | undefined,
    theirs: ModelItem<'entity_types'>['requirements']
  ) => [
    ...theirs,
    ...(mine ?? []).filter(r => local.channels.has(r.channel) || local.attributes.has(r.attribute))
  ];
  /** Documents exported before assets could be required leave the target's alone. */
  const localAssetRequirements = (
    mine: ModelItem<'families'>['asset_requirements'],
    theirs: ModelItem<'families'>['asset_requirements']
  ) => {
    const asset_requirements =
      theirs === undefined
        ? mine
        : [
            ...theirs,
            ...(mine ?? []).filter(
              r =>
                (local.channels.has(r.channel) || local.assetRoles.has(r.role_code)) &&
                !theirs.some(other => assetRequirementKey(other) === assetRequirementKey(r))
            )
          ];
    return asset_requirements === undefined ? {} : { asset_requirements };
  };
  const withLocal = (theirs: string[], mine: string[] | undefined, only: Set<string>) => [
    ...theirs,
    ...(mine ?? []).filter(code => only.has(code))
  ];

  const pluginTypes = new Set(
    [...existing.types.values()].filter(type => type.plugin !== null).map(type => type.code)
  );
  if (result.entity_types) {
    result.entity_types = result.entity_types.flatMap(type => {
      const mine = existing.types.get(type.code);
      if (mine && mine.plugin !== null) return [mine];
      if (type.plugin !== null) {
        needsPlugin('entity_types', type.code);
        return [];
      }
      // Documents exported before identifier types were added leave the target's alone
      const identifier_types = type.identifier_types ?? mine?.identifier_types ?? [];
      const primary_identifier =
        type.primary_identifier === undefined ? mine?.primary_identifier : type.primary_identifier;
      const identified = primary_identifier === undefined ? {} : { primary_identifier };
      const title_attribute =
        type.title_attribute === undefined ? mine?.title_attribute : type.title_attribute;
      const named = title_attribute === undefined ? {} : { title_attribute };
      // So do those from before attributes could be hidden
      const hidden_attributes =
        type.hidden_attributes === undefined
          ? mine?.hidden_attributes
          : withLocal(type.hidden_attributes, mine?.hidden_attributes, local.attributes);
      const hiding = hidden_attributes === undefined ? {} : { hidden_attributes };
      return [
        {
          ...type,
          ...labelsOf(type, mine),
          // Documents exported before icons were added leave the target's choice alone.
          icon: type.icon === undefined ? (mine?.icon ?? null) : type.icon,
          // So do those from before asset roles were; a new type then accepts none.
          asset_roles:
            type.asset_roles === undefined
              ? (mine?.asset_roles ?? [])
              : [
                  ...type.asset_roles,
                  ...(mine?.asset_roles?.filter(({ role }) => local.assetRoles.has(role)) ?? [])
                ],
          can_be_categorized: type.can_be_categorized ?? mine?.can_be_categorized ?? false,
          base_groups: withLocal(type.base_groups, mine?.base_groups, local.groups),
          ...hiding,
          identifier_types,
          ...identified,
          ...named,
          requirements: localRequirements(mine?.requirements, type.requirements),
          ...localAssetRequirements(mine?.asset_requirements, type.asset_requirements)
        }
      ];
    });
  }
  if (result.families) {
    result.families = result.families.flatMap(family => {
      const key = itemKeys.families(family);
      const mine = existing.families.get(key);
      if (pluginTypes.has(family.entity_type)) {
        if (mine) return [mine];
        needsPlugin('families', key);
        return [];
      }
      const hidden_attributes =
        family.hidden_attributes === undefined
          ? mine?.hidden_attributes
          : withLocal(family.hidden_attributes, mine?.hidden_attributes, local.attributes);
      return [
        {
          ...family,
          ...labelsOf(family, mine),
          groups: withLocal(family.groups, mine?.groups, local.groups),
          ...(hidden_attributes === undefined ? {} : { hidden_attributes }),
          requirements: localRequirements(mine?.requirements, family.requirements),
          ...localAssetRequirements(mine?.asset_requirements, family.asset_requirements)
        }
      ];
    });
  }
  /** What is set on the types of plugins cannot change, so it stays as it is here. */
  const keepOfPluginTypes = <T extends { entity_type: string }>(
    mine: T[] | undefined,
    theirs: T[]
  ) => [
    ...theirs.filter(item => !pluginTypes.has(item.entity_type)),
    ...(mine ?? []).filter(item => pluginTypes.has(item.entity_type))
  ];
  if (result.variant_definitions) {
    result.variant_definitions = keepOfPluginTypes(
      current.variant_definitions,
      result.variant_definitions
    );
  }
  if (result.quality_criteria) {
    result.quality_criteria = keepOfPluginTypes(current.quality_criteria, result.quality_criteria);
  }

  if (result.catalogs) {
    const mineByCode = keyed(current, 'catalogs');
    result.catalogs = result.catalogs.map(catalog => {
      const mine = mineByCode.get(catalog.code);
      // Documents exported before there were conditions leave those of the target alone
      const criteria = catalog.criteria === undefined ? (mine?.criteria ?? null) : catalog.criteria;
      if (mine && !mine.criteria && criteria) {
        notes.set(
          `catalogs/${catalog.code}`,
          'Its products now follow the conditions; those added by hand that do not match leave it'
        );
      } else if (mine?.criteria && !criteria) {
        notes.set(
          `catalogs/${catalog.code}`,
          'It is filled by hand from now on and keeps its records, but not what was never included'
        );
      }
      // As are those from before a catalog had a market
      return {
        ...catalog,
        criteria,
        country: catalog.country === undefined ? (mine?.country ?? null) : catalog.country,
        size_system:
          catalog.size_system === undefined ? (mine?.size_system ?? null) : catalog.size_system,
        locales:
          catalog.locales === undefined
            ? (mine?.locales ?? [])
            : withLocal(catalog.locales, mine?.locales, local.locales),
        currencies: catalog.currencies ?? mine?.currencies ?? []
      };
    });
  }

  if (result.categories) {
    const mineByKey = keyed(current, 'categories');
    result.categories = result.categories.map(category => {
      const key = itemKeys.categories(category);
      const mine = mineByKey.get(key);
      // Documents exported before criteria were added leave the target's alone
      const criteria =
        category.criteria === undefined ? (mine?.criteria ?? null) : category.criteria;
      if (mine && !mine.criteria && criteria) {
        notes.set(
          `categories/${key}`,
          'Its records now follow the criteria; those placed by hand that do not match leave it'
        );
      } else if (mine?.criteria && !criteria) {
        notes.set(
          `categories/${key}`,
          'It becomes manual and keeps its records, but not what was pinned or excluded'
        );
      }
      return { ...category, criteria };
    });
  }

  if (result.channels) {
    const mineByCode = keyed(current, 'channels');
    result.channels = result.channels.map(channel => {
      const mine = mineByCode.get(channel.code);
      if (!mine) {
        return {
          ...channel,
          criteria: channel.criteria ?? null,
          content_generation: channel.content_generation ?? null,
          requires_category: channel.requires_category ?? false,
          mappings: channel.mappings.map(mapping => ({
            ...mapping,
            passport_access: mapping.passport_access ?? 'public'
          }))
        };
      }
      // Documents exported before there were conditions leave those of the target alone
      const criteria = channel.criteria === undefined ? (mine.criteria ?? null) : channel.criteria;
      if (!isDeepStrictEqual(criteria, mine.criteria ?? null)) {
        notes.set(
          `channels/${channel.code}`,
          criteria
            ? 'It only sends the products that meet its conditions; others are taken off its targets'
            : 'It sends everything in its catalog from now on'
        );
      }
      const linked = new Set(channel.category_trees.map(link => `${link.tree}/${link.role}`));
      return {
        ...channel,
        criteria,
        content_generation:
          channel.content_generation === undefined
            ? (mine.content_generation ?? null)
            : channel.content_generation,
        requires_category: channel.requires_category ?? mine.requires_category ?? false,
        locales:
          channel.locales && withLocal(channel.locales, mine.locales ?? undefined, local.locales),
        category_trees: [
          ...channel.category_trees,
          ...mine.category_trees.filter(
            link => local.trees.has(link.tree) && !linked.has(`${link.tree}/${link.role}`)
          )
        ],
        mappings: [
          // Documents exported before passport access must not make a restricted attribute public
          ...channel.mappings.map(mapping => ({
            ...mapping,
            passport_access:
              mapping.passport_access ??
              mine.mappings.find(({ attribute }) => attribute === mapping.attribute)
                ?.passport_access ??
              'public'
          })),
          ...mine.mappings.filter(mapping => local.attributes.has(mapping.attribute))
        ],
        templates: [
          ...channel.templates,
          // Templates that insert an attribute only this workspace has
          ...mine.templates.filter(
            template =>
              !channel.templates.some(t => t.target_field === template.target_field) &&
              [template.template, ...Object.values(template.locale_templates)].some(text =>
                placeholdersOf(parseTemplate(text)).some(code => local.attributes.has(code))
              )
          )
        ],
        assets: {
          ...channel.assets,
          rules: [
            ...channel.assets.rules,
            ...mine.assets.rules.filter(
              rule => rule.role !== null && local.assetRoles.has(rule.role)
            )
          ]
        }
      };
    });
  }

  if (result.rules) {
    const mineByCode = keyed(current, 'rules');
    // Older documents have no filter or list of actions, which is not a difference in itself
    result.rules = result.rules.map(({ families, conditions, target, action, ...rule }) => ({
      ...rule,
      ...(!rule.check && {
        catalogs: catalogsKept(rule, mineByCode.get(rule.code)?.catalogs)
      }),
      ...ruleStatusOfItem(rule, mineByCode.get(rule.code)),
      ...ruleActionsOfItem({ ...rule, target, action }),
      output: rule.output ?? mineByCode.get(rule.code)?.output ?? 'write',
      // The rule of the workspace may write where that of the document checks
      runs: rule.runs ?? (rule.check ? undefined : mineByCode.get(rule.code)?.runs) ?? 'on_change',
      record_filter:
        rule.record_filter ??
        filterOfOldItem({ families, conditions }, mineByCode.get(rule.code)?.record_filter)
    }));
  }

  return { document: canonicalize(result), problems, notes };
};

/**
 * The status of a rule in a document. An older one has only `enabled`, which is left as it is when
 * it says something else than the workspace: turning a rule off with it also removes its values.
 */
const ruleStatusOfItem = (
  { status, enabled }: Pick<ModelItem<'rules'>, 'status' | 'enabled'>,
  mine: ModelItem<'rules'> | undefined
): Pick<ModelItem<'rules'>, 'status' | 'enabled'> => {
  if (status !== undefined) return { status, enabled: status === 'active' };
  return mine?.status !== undefined && mine.enabled === enabled
    ? { status: mine.status, enabled }
    : { enabled };
};

const labelOf = (key: string, item: AnyItem) =>
  (item['label'] ?? item['name'] ?? item['word'] ?? key) as string;

/** Why an item only in the target stays there whatever the import is asked to do, if it does. */
const removalLimit = (section: ModelSection, item: AnyItem) => {
  if (section === 'entity_types') return 'Entity types cannot be removed';
  if (section === 'category_trees' && item['kind'] === 'master') {
    return 'The master tree cannot be removed';
  }
  return undefined;
};

/** Items only in the target that are not worth listing: they go with something else, or are gone. */
const isImplied = (section: ModelSection, item: AnyItem, current: ModelDocument) => {
  if (section === 'attributes') {
    const attribute = item as ModelItem<'attributes'>;
    return attribute.archived || attribute.scope.kind === 'plugin';
  }
  if (section === 'attribute_groups') {
    return (item as ModelItem<'attribute_groups'>).scope.kind === 'plugin';
  }
  if (section === 'families') {
    const family = item as ModelItem<'families'>;
    const type = keyed(current, 'entity_types').get(family.entity_type);
    // The default family goes with its type, and a plugin's types are the plugin's
    return family.code === 'default' || (type !== undefined && type.plugin !== null);
  }
  return section === 'entity_types' && (item as ModelItem<'entity_types'>).plugin !== null;
};

/** The criteria of a category before and after, when they differ. */
const criteriaChange = (mine: AnyItem | undefined, item: AnyItem) => {
  const before = (mine as ModelItem<'categories'> | undefined)?.criteria ?? null;
  const after = (item as ModelItem<'categories'>).criteria ?? null;
  return isDeepStrictEqual(before, after) ? {} : { criteria: { before, after } };
};

/** What differs between the workspace and the document, section by section. */
export const diffModel = (
  current: ModelDocument,
  incoming: ModelDocument,
  notes: ReadonlyMap<string, string> = new Map()
): PlannedChange[] => {
  const changes: PlannedChange[] = [];
  for (const section of MODEL_SECTIONS) {
    if (incoming[section] === undefined) continue;
    const before = keyed(current, section) as Map<string, AnyItem>;
    const after = keyed(incoming, section) as Map<string, AnyItem>;

    for (const [key, item] of after) {
      const mine = before.get(key);
      const fields = mine
        ? [...new Set([...Object.keys(mine), ...Object.keys(item)])].filter(
            field => !isDeepStrictEqual(mine[field], item[field])
          )
        : [];
      // A word is ignored in any case
      if (mine && (fields.length === 0 || section === 'ignored_words')) continue;
      const note =
        notes.get(`${section}/${key}`) ??
        (section === 'category_mappings'
          ? 'Left out if the taxonomy has not been imported here'
          : undefined);
      changes.push({
        section,
        key,
        label: labelOf(key, item),
        action: mine ? 'change' : 'add',
        fields: fields.sort(compare),
        ...(section === 'categories' && criteriaChange(mine, item)),
        before: mine ?? null,
        after: item,
        ...(note ? { note } : {})
      });
    }

    for (const [key, item] of before) {
      if (after.has(key) || isImplied(section, item, current)) continue;
      const limit = removalLimit(section, item);
      const note = limit ?? (section === 'attributes' ? 'Archived, not deleted' : undefined);
      changes.push({
        section,
        key,
        label: labelOf(key, item),
        action: 'remove',
        fields: [],
        before: item,
        after: null,
        ...(note ? { note } : {}),
        ...(limit ? { skip: true } : {})
      });
    }
  }
  return changes;
};
