import { relabel } from '@hyllahq/api-types/modelLabels';
import { canBePrimaryIdentifier } from '@hyllahq/api-types/identifierTypes';
import type { ModelDocument, ModelItem } from '@hyllahq/api-types/modelTransferContract';
import { canBeTitleAttribute } from '@hyllahq/api-types/titleAttribute';
import { isDeepStrictEqual } from 'node:util';
import { itemKeys, itemsOf, keyed } from '../modelTransfer/diffModel';

type Coded = { code: string };
type Column = Coded & { options?: Coded[] };
type Config = { options?: Coded[]; columns?: Column[]; entity_types?: string[] };

type AssetRoles = ModelItem<'entity_types'>['asset_roles'];
type AssetRoleEntry = NonNullable<AssetRoles>[number];

/** What is published and neither here nor removed here since the last version. */
const missingFrom = <T>(
  mine: readonly T[],
  published: readonly T[],
  before: readonly T[],
  key: (item: T) => string
) => {
  const known = new Set([...mine, ...before].map(key));
  return published.filter(item => !known.has(key(item)));
};
const self = (code: string) => code;
const codeOf = (item: Coded) => item.code;

/** The settings of an attribute here, with the options and columns that upstream has added. */
const extendConfig = (mine: Config, published: Config, types: ReadonlySet<string>): Config => {
  const config: Config = { ...mine };
  if (mine.options) {
    config.options = [
      ...mine.options,
      ...missingFrom(mine.options, published.options ?? [], [], codeOf)
    ];
  }
  if (mine.columns) {
    const theirs = new Map((published.columns ?? []).map(column => [column.code, column]));
    config.columns = [
      ...mine.columns.map(column =>
        column.options
          ? {
              ...column,
              options: [
                ...column.options,
                ...missingFrom(column.options, theirs.get(column.code)?.options ?? [], [], codeOf)
              ]
            }
          : column
      ),
      ...missingFrom(mine.columns, published.columns ?? [], [], codeOf)
    ];
  }
  if (mine.entity_types) {
    config.entity_types = [
      ...mine.entity_types,
      ...missingFrom(mine.entity_types, published.entity_types ?? [], [], self).filter(code =>
        types.has(code)
      )
    ];
  }
  return config;
};

export type AdditiveModel = {
  /** What the model of this workspace becomes */
  document: ModelDocument;
  changed: boolean;
  /** Attributes that have another type here */
  mismatched: string[];
};

/**
 * The model of a workspace with what a published model adds to it. What is here stays as it is
 * and only gains options, columns and places in groups. What the last version applied had and is
 * gone here was removed on purpose, so it is not added again.
 */
export const additiveModel = (
  current: ModelDocument,
  published: ModelDocument,
  previous: ModelDocument | null
): AdditiveModel => {
  const before = previous ?? { format: published.format, version: published.version };
  const added = <
    S extends 'locales' | 'attribute_groups' | 'attributes' | 'entity_types' | 'asset_roles'
  >(
    section: S
  ) =>
    missingFrom(
      itemsOf(current, section) as (ModelItem<S> & Coded)[],
      itemsOf(published, section) as (ModelItem<S> & Coded)[],
      itemsOf(before, section) as (ModelItem<S> & Coded)[],
      codeOf
    );
  const codesWith = (mine: readonly Coded[] | undefined, extra: readonly Coded[]) =>
    new Set([...(mine ?? []), ...extra].map(codeOf));

  const newLocales = added('locales');
  const newGroups = added('attribute_groups');
  const newAttributes = added('attributes');
  const newTypes = added('entity_types');
  const newRoles = added('asset_roles');
  const roles = codesWith(current.asset_roles, newRoles);
  const locales = codesWith(current.locales, newLocales);

  const isModelLanguage = (item: ModelItem<'locales'>) => item.is_model_language === true;
  const languageThere = published.locales?.find(isModelLanguage)?.code ?? null;
  const languageHere =
    current.locales?.find(isModelLanguage)?.code ??
    newLocales.find(isModelLanguage)?.code ??
    newLocales.map(codeOf).sort()[0] ??
    null;
  /** An item of upstream named in the model language here, with what else is in a language here. */
  const named = <T extends { label: string; labels?: Record<string, string> | undefined }>(
    item: T
  ): T => {
    if (item.labels === undefined) return item;
    const { label, labels } = relabel(
      { label: item.label, labels: item.labels },
      languageThere,
      languageHere
    );
    return {
      ...item,
      label,
      labels: Object.fromEntries(
        Object.entries(labels).filter(([code]) => locales.has(code) && code !== languageHere)
      )
    };
  };
  const groups = codesWith(current.attribute_groups, newGroups);
  const attributes = codesWith(current.attributes, newAttributes);
  const types = codesWith(current.entity_types, newTypes);

  const typesHere = keyed(current, 'entity_types');
  /** Families and variants of a plugin's type cannot change here, just like the type. */
  const isOfPlugin = (typeCode: string) => (typesHere.get(typeCode)?.plugin ?? null) !== null;

  const familyKey = itemKeys.families;
  const newFamilies = missingFrom(
    current.families ?? [],
    published.families ?? [],
    before.families ?? [],
    familyKey
  ).filter(family => types.has(family.entity_type) && !isOfPlugin(family.entity_type));
  const families = new Set([...(current.families ?? []), ...newFamilies].map(familyKey));
  const familiesHere = keyed(current, 'families');
  /** Whether the type or family of a variant definition hides an attribute here. */
  const isHiddenHere = (
    { entity_type, family }: ModelItem<'variant_definitions'>,
    code: string
  ): boolean =>
    [typesHere.get(entity_type), familiesHere.get(`${entity_type}/${family}`)].some(owner =>
      owner?.hidden_attributes?.includes(code)
    );
  const newDefinitions = missingFrom(
    current.variant_definitions ?? [],
    published.variant_definitions ?? [],
    before.variant_definitions ?? [],
    itemKeys.variant_definitions
  ).filter(
    item =>
      !isOfPlugin(item.entity_type) &&
      families.has(`${item.entity_type}/${item.family}`) &&
      item.levels.every(level =>
        level.axes.every(code => attributes.has(code) && !isHiddenHere(item, code))
      )
  );

  const scopeOf = (scope: ModelItem<'attributes'>['scope']) =>
    (scope.kind === 'family' && !families.has(`${scope.entity_type}/${scope.code}`)) ||
    (scope.kind === 'entity_type' && !types.has(scope.code))
      ? { kind: 'global' as const }
      : scope;
  const known = (codes: readonly string[], among: ReadonlySet<string>) =>
    codes.filter(code => among.has(code));

  const theirs = {
    attributes: keyed(published, 'attributes'),
    types: keyed(published, 'entity_types'),
    families: keyed(published, 'families')
  };
  const earlier = {
    attributes: keyed(before, 'attributes'),
    types: keyed(before, 'entity_types'),
    families: keyed(before, 'families')
  };
  const withGroups = (
    mine: readonly string[],
    incoming: readonly string[],
    old: readonly string[] = []
  ) => [...mine, ...known(missingFrom(mine, incoming, old, self), groups)];

  const roleKinds = new Map(
    [...(current.asset_roles ?? []), ...newRoles].map(role => [role.code, role.kinds])
  );
  /** The entries for roles there are here, with only the kinds the role takes here. */
  const fitting = (entries: readonly AssetRoleEntry[]): AssetRoleEntry[] =>
    entries.flatMap<AssetRoleEntry>(({ role, kinds }) => {
      const taken = roleKinds.get(role);
      if (taken === undefined) return [];
      if (kinds === null) return [{ role, kinds }];
      const fit = kinds.filter(kind => taken.includes(kind));
      return fit.length === 0 ? [] : [{ role, kinds: fit }];
    });
  /** The roles a type here accepts, with those upstream has added since the last version. */
  const withRoles = (
    mine: AssetRoles,
    incoming: AssetRoles,
    old: ModelItem<'entity_types'> | undefined
  ): AssetRoles => {
    // Nothing to add when upstream names no roles in particular
    if (!mine || !incoming || (old && !old.asset_roles)) return mine;
    return [
      ...mine,
      ...fitting(missingFrom(mine, incoming, old?.asset_roles ?? [], entry => entry.role))
    ];
  };

  const mismatched: string[] = [];
  const document: ModelDocument = {
    format: current.format,
    version: current.version,
    locales: [
      ...(current.locales ?? []),
      ...newLocales.map(item => ({
        ...item,
        // The names here stay in the language they are in
        ...(item.is_model_language !== undefined && {
          is_model_language: item.code === languageHere
        }),
        fallback_code:
          item.fallback_code !== null && locales.has(item.fallback_code) ? item.fallback_code : null
      }))
    ],
    attribute_groups: [
      ...(current.attribute_groups ?? []),
      ...newGroups.map(item => ({ ...named(item), scope: scopeOf(item.scope) }))
    ],
    attributes: [
      ...(current.attributes ?? []).map(mine => {
        const published = theirs.attributes.get(mine.code);
        if (published === undefined) return mine;
        if (published.type !== mine.type) {
          mismatched.push(mine.code);
          return mine;
        }
        if (mine.archived) return mine;
        const groups = withGroups(
          mine.groups,
          published.groups,
          earlier.attributes.get(mine.code)?.groups
        );
        if (mine.scope.kind === 'plugin') return { ...mine, groups };
        const config = extendConfig(mine.config as Config, published.config as Config, types);
        return { ...mine, groups, config: config as Record<string, unknown> };
      }),
      ...newAttributes.map(item => ({
        ...named(item),
        scope: scopeOf(item.scope),
        groups: known(item.groups, groups),
        config:
          item.type === 'entity_reference'
            ? {
                ...item.config,
                entity_types: known((item.config as Config).entity_types ?? [], types)
              }
            : item.config
      }))
    ],
    entity_types: [
      ...(current.entity_types ?? []).map(mine => {
        const published = theirs.types.get(mine.code);
        if (published === undefined || mine.plugin !== null) return mine;
        const newIdentifierTypes = missingFrom(
          mine.identifier_types ?? [],
          published.identifier_types ?? [],
          earlier.types.get(mine.code)?.identifier_types ?? [],
          codeOf
        );
        const extended =
          newIdentifierTypes.length === 0
            ? mine
            : {
                ...mine,
                identifier_types: [...(mine.identifier_types ?? []), ...newIdentifierTypes]
              };
        return {
          ...extended,
          asset_roles: withRoles(
            mine.asset_roles,
            published.asset_roles,
            earlier.types.get(mine.code)
          ),
          base_groups: withGroups(
            mine.base_groups,
            published.base_groups,
            earlier.types.get(mine.code)?.base_groups
          )
        };
      }),
      ...newTypes.map(item => ({
        ...named(item),
        ...(item.asset_roles && { asset_roles: fitting(item.asset_roles) }),
        base_groups: known(item.base_groups, groups)
      }))
    ],
    families: [
      ...(current.families ?? []).map(mine => {
        const key = familyKey(mine);
        const published = theirs.families.get(key);
        if (published === undefined || isOfPlugin(mine.entity_type)) return mine;
        return {
          ...mine,
          groups: withGroups(mine.groups, published.groups, earlier.families.get(key)?.groups)
        };
      }),
      ...newFamilies.map(item => ({ ...named(item), groups: known(item.groups, groups) }))
    ],
    variant_definitions: [
      ...(current.variant_definitions ?? []),
      ...newDefinitions.map(item => ({
        ...item,
        levels: item.levels.map(level => ({
          ...level,
          attributes: known(level.attributes, attributes).filter(code => !isHiddenHere(item, code))
        }))
      }))
    ]
  };
  if (current.asset_roles !== undefined || newRoles.length > 0) {
    document.asset_roles = [
      ...(current.asset_roles ?? []),
      ...newRoles.map(item => ({
        ...item,
        demote_to: item.demote_to !== null && roles.has(item.demote_to) ? item.demote_to : null
      }))
    ];
  }
  // A new type is identified and named as published only when the attribute here can do so
  const attributesHere = keyed(document, 'attributes');
  const newTypeCodes = new Set(newTypes.map(codeOf));
  const attributesBefore = keyed(current, 'attributes');
  const inGroups = (
    attribute: ModelItem<'attributes'> | undefined,
    codes: readonly string[]
  ): boolean => attribute?.groups.some(code => codes.includes(code)) ?? false;
  /**
   * What a type hides, with what upstream hides of the attributes it gains. One the type already
   * had stays as it is here, as records may use it.
   */
  const withHidden = (type: ModelItem<'entity_types'>): ModelItem<'entity_types'> => {
    if (type.plugin !== null) return type;
    const groupsBefore = [
      ...(typesHere.get(type.code)?.base_groups ?? []),
      ...(current.families ?? [])
        .filter(family => family.entity_type === type.code)
        .flatMap(family => family.groups)
    ];
    const mine = typesHere.get(type.code)?.hidden_attributes ?? [];
    const gained = (theirs.types.get(type.code)?.hidden_attributes ?? []).filter(
      code =>
        !mine.includes(code) &&
        !inGroups(attributesBefore.get(code), groupsBefore) &&
        inGroups(attributesHere.get(code), type.base_groups)
    );
    if (gained.length > 0) return { ...type, hidden_attributes: [...mine, ...gained] };
    // A new type is as published, but for attributes that are not in its groups here
    return newTypeCodes.has(type.code) && type.hidden_attributes
      ? { ...type, hidden_attributes: [] }
      : type;
  };
  document.entity_types = document.entity_types?.map(withHidden).map(type => {
    if (!newTypeCodes.has(type.code)) return type;
    const usable = (code: string, canBe: (attribute: ModelItem<'attributes'>) => boolean) => {
      const attribute = attributesHere.get(code);
      return (
        attribute !== undefined &&
        canBe(attribute) &&
        attribute.scope.kind !== 'family' &&
        (attribute.scope.kind !== 'entity_type' || attribute.scope.code === type.code)
      );
    };
    const primary = type.primary_identifier;
    const title = type.title_attribute;
    return {
      ...type,
      ...(primary?.kind === 'attribute' && !usable(primary.attribute, canBePrimaryIdentifier)
        ? { primary_identifier: null }
        : {}),
      ...(title && !usable(title, canBeTitleAttribute) ? { title_attribute: null } : {})
    };
  });
  const typesAfter = keyed(document, 'entity_types');
  /** The same for a family, which also hides nothing that its type needs in every family here. */
  document.families = document.families?.map(family => {
    const type = typesAfter.get(family.entity_type);
    const incoming = theirs.families.get(familyKey(family))?.hidden_attributes;
    if (!type || type.plugin !== null || !incoming) return family;
    const before = familiesHere.get(familyKey(family));
    const mine = before?.hidden_attributes ?? [];
    const groupsBefore = before
      ? [...(typesHere.get(type.code)?.base_groups ?? []), ...before.groups]
      : [];
    const needed = [
      type.title_attribute,
      type.primary_identifier?.kind === 'attribute' ? type.primary_identifier.attribute : null,
      ...type.requirements.map(({ attribute }) => attribute)
    ];
    const gained = incoming.filter(
      code =>
        !mine.includes(code) &&
        !needed.includes(code) &&
        !inGroups(attributesBefore.get(code), groupsBefore) &&
        inGroups(attributesHere.get(code), [...type.base_groups, ...family.groups])
    );
    if (before && gained.length === 0) return family;
    return { ...family, hidden_attributes: [...mine, ...gained] };
  });

  const newRelationTypes = missingFrom(
    current.relation_types ?? [],
    published.relation_types ?? [],
    before.relation_types ?? [],
    codeOf
  ).flatMap(item => {
    const sources = known(item.source_entity_types, types);
    const targets = known(item.target_entity_types, types);
    // Left without any type it would allow every one, so it is not added
    const emptied = (from: string[], to: string[]) => from.length > 0 && to.length === 0;
    return emptied(item.source_entity_types, sources) || emptied(item.target_entity_types, targets)
      ? []
      : [{ ...item, source_entity_types: sources, target_entity_types: targets }];
  });
  if (current.relation_types !== undefined || newRelationTypes.length > 0) {
    document.relation_types = [...(current.relation_types ?? []), ...newRelationTypes];
  }
  const same = (
    [
      'locales',
      'attribute_groups',
      'attributes',
      'entity_types',
      'families',
      'variant_definitions',
      'asset_roles',
      'relation_types'
    ] as const
  ).every(section => isDeepStrictEqual(document[section] ?? [], current[section] ?? []));
  return { document, changed: !same, mismatched };
};
