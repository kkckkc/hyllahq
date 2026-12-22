import type { AttributeType } from '@hyllahq/api-types/attributesContract';
import type { ModelDraft } from '@hyllahq/api-types/modelProposalContract';
import { emptyDraft } from '../attributes/attributeDraft';
import { widgetOf } from '../attributeTypes/registry';

/** The types that an attribute can be proposed with, or changed to. */
export const PROPOSED_TYPES = [
  'text',
  'rich_text',
  'number',
  'measurement',
  'select',
  'multi_select',
  'boolean',
  'date',
  'price',
  'entity_reference'
] as const satisfies readonly AttributeType[];

export type DraftSection = 'entity_types' | 'families' | 'groups' | 'attributes';
export type DraftAttribute = ModelDraft['attributes'][number];

/**
 * A draft under review. What is left out is kept by its place in the draft, which never changes,
 * so that it can be put back as it was.
 */
export type Review = { draft: ModelDraft; excluded: ReadonlySet<string> };

export const itemKey = (section: DraftSection, index: number) => `${section}/${index}`;

const CODE = /^[a-z][a-z0-9_]{0,63}$/;

type Option = { code: string; label: string };
const optionsOf = (config: Record<string, unknown>) => (config['options'] ?? []) as Option[];
const targetsOf = (config: Record<string, unknown>) => (config['entity_types'] ?? []) as string[];

/** What is created: without what is left out, and without what cannot be there on its own. */
export const includedDraft = ({ draft, excluded }: Review): ModelDraft => {
  const kept = <T>(section: DraftSection, items: readonly T[]) =>
    items.filter((_, index) => !excluded.has(itemKey(section, index)));
  const entityTypes = kept('entity_types', draft.entity_types);
  const typeCodes = new Set(entityTypes.map(type => type.code));
  const goneTypes = new Set(
    draft.entity_types.filter(type => !typeCodes.has(type.code)).map(type => type.code)
  );

  const families = kept('families', draft.families).filter(f => typeCodes.has(f.entity_type));
  const hasFamily = (type: string, code: string) =>
    families.some(family => family.entity_type === type && family.code === code);
  const groups = kept('groups', draft.groups).flatMap(group => {
    if (!typeCodes.has(group.entity_type)) return [];
    const included = group.families.filter(code => hasFamily(group.entity_type, code));
    // A group without families is for all of them, which is not what it was
    if (group.families.length > 0 && included.length === 0) return [];
    return [{ ...group, families: included }];
  });
  const groupCodes = new Set(groups.map(group => group.code));

  const attributes = kept('attributes', draft.attributes).flatMap(attribute => {
    const placed = attribute.groups.filter(code => groupCodes.has(code));
    if (attribute.existing) return [{ ...attribute, groups: placed }];
    if (placed.length === 0) return [];
    if (attribute.type !== 'entity_reference') return [{ ...attribute, groups: placed }];
    const targets = targetsOf(attribute.config).filter(code => !goneTypes.has(code));
    return targets.length === 0
      ? []
      : [{ ...attribute, groups: placed, config: { ...attribute.config, entity_types: targets } }];
  });
  const attributeCodes = new Set(attributes.map(attribute => attribute.code));

  const source = draft.import_source;
  const create = source?.create;
  return {
    entity_types: entityTypes,
    families,
    groups,
    attributes,
    columns: draft.columns.map(column =>
      column.attribute !== null && attributeCodes.has(column.attribute)
        ? column
        : { ...column, attribute: null, locale: null, value_map: null }
    ),
    import_source: source && {
      ...source,
      create:
        create && typeCodes.has(create.entity_type)
          ? {
              ...create,
              family: hasFamily(create.entity_type, create.family) ? create.family : 'default'
            }
          : null
    }
  };
};

export const toggleItem = (
  review: Review,
  section: DraftSection,
  index: number,
  included: boolean
): Review => {
  const excluded = new Set(review.excluded);
  if (included) excluded.delete(itemKey(section, index));
  else excluded.add(itemKey(section, index));
  return { ...review, excluded };
};

export type CodeProblem = 'invalid' | 'taken';

/** Why an item cannot have a code; the server checks against the workspace as well. */
export const codeProblem = (
  draft: ModelDraft,
  section: DraftSection,
  index: number,
  code: string
): CodeProblem | null => {
  if (!CODE.test(code)) return 'invalid';
  const type = section === 'families' ? draft.families[index]!.entity_type : null;
  const taken = draft[section].some(
    (item, at) =>
      at !== index &&
      item.code === code &&
      (type === null || (item as ModelDraft['families'][number]).entity_type === type)
  );
  return taken ? 'taken' : null;
};

const replaced = (codes: readonly string[], from: string, to: string) =>
  codes.map(code => (code === from ? to : code));

/** Changes the code of an item, and everything that refers to it. */
export const renameItem = (
  draft: ModelDraft,
  section: DraftSection,
  index: number,
  code: string
): ModelDraft => {
  const from = draft[section][index]!.code;
  const own = <T extends { code: string }>(items: readonly T[]) =>
    items.map((item, at) => (at === index ? { ...item, code } : item));
  const swap = (value: string) => (value === from ? code : value);
  const source = draft.import_source;

  if (section === 'entity_types') {
    return {
      ...draft,
      entity_types: own(draft.entity_types),
      families: draft.families.map(f => ({ ...f, entity_type: swap(f.entity_type) })),
      groups: draft.groups.map(g => ({ ...g, entity_type: swap(g.entity_type) })),
      attributes: draft.attributes.map(a =>
        a.type === 'entity_reference' && !a.existing
          ? {
              ...a,
              config: { ...a.config, entity_types: replaced(targetsOf(a.config), from, code) }
            }
          : a
      ),
      import_source: source && {
        ...source,
        create: source.create && {
          ...source.create,
          entity_type: swap(source.create.entity_type)
        }
      }
    };
  }
  if (section === 'families') {
    const type = draft.families[index]!.entity_type;
    return {
      ...draft,
      families: own(draft.families),
      groups: draft.groups.map(g =>
        g.entity_type === type ? { ...g, families: replaced(g.families, from, code) } : g
      ),
      import_source: source && {
        ...source,
        create:
          source.create?.entity_type === type
            ? { ...source.create, family: swap(source.create.family) }
            : source.create
      }
    };
  }
  if (section === 'groups') {
    return {
      ...draft,
      groups: own(draft.groups),
      attributes: draft.attributes.map(a => ({ ...a, groups: replaced(a.groups, from, code) }))
    };
  }
  return {
    ...draft,
    attributes: own(draft.attributes),
    columns: draft.columns.map(column =>
      column.attribute === from ? { ...column, attribute: code } : column
    )
  };
};

export const relabelItem = (
  draft: ModelDraft,
  section: DraftSection,
  index: number,
  label: string
): ModelDraft => ({
  ...draft,
  [section]: draft[section].map((item, at) => (at === index ? { ...item, label } : item))
});

export const changeAttribute = (
  draft: ModelDraft,
  index: number,
  change: Partial<Omit<DraftAttribute, 'code' | 'type' | 'config'>>
): ModelDraft => ({
  ...draft,
  attributes: draft.attributes.map((item, at) => (at === index ? { ...item, ...change } : item))
});

/** Gives an attribute another type, with the settings the type starts with. */
export const retypeAttribute = (
  draft: ModelDraft,
  index: number,
  type: AttributeType
): ModelDraft => {
  const { code, label } = draft.attributes[index]!;
  const target = draft.entity_types.find(candidate => candidate.reference)?.code;
  const config =
    type === 'entity_reference'
      ? { entity_types: target === undefined ? [] : [target], multiple: false }
      : widgetOf(type).settings.toConfig({ ...emptyDraft(), type, code, label });
  return {
    ...draft,
    attributes: draft.attributes.map((item, at) =>
      at === index ? { ...item, type, config } : item
    ),
    // What the cells of a column stand for goes with the options they were read as
    columns: draft.columns.map(column =>
      column.attribute === code ? { ...column, value_map: null } : column
    )
  };
};

/** Changes the settings of an attribute; values of its columns follow options that get new codes. */
export const configureAttribute = (
  draft: ModelDraft,
  index: number,
  config: Record<string, unknown>
): ModelDraft => {
  const attribute = draft.attributes[index]!;
  const previous = optionsOf(attribute.config);
  const next = optionsOf(config);
  const without = (options: readonly Option[], others: readonly Option[]) =>
    options.filter(option => !others.some(other => other.code === option.code));
  const gone = without(previous, next);
  const added = without(next, previous);
  const codes = new Map(
    previous.filter(option => !gone.includes(option)).map(({ code }) => [code, code])
  );
  // Labels can be the same, as long values are cut short: only a label that tells one option counts
  for (const { code, label } of gone) {
    const renamed = added.filter(option => option.label === label);
    if (renamed.length === 1 && gone.filter(option => option.label === label).length === 1) {
      codes.set(code, renamed[0]!.code);
    }
  }
  return {
    ...draft,
    attributes: draft.attributes.map((item, at) => (at === index ? { ...item, config } : item)),
    columns: draft.columns.map(column =>
      column.attribute === attribute.code && column.value_map !== null
        ? {
            ...column,
            value_map: Object.fromEntries(
              Object.entries(column.value_map).flatMap(([value, code]) => {
                const option = codes.get(code);
                return option === undefined ? [] : [[value, option]];
              })
            )
          }
        : column
    )
  };
};

/** Tells which language a column is in, for a translated attribute. */
export const localizeColumn = (
  draft: ModelDraft,
  name: string,
  locale: string | null
): ModelDraft => ({
  ...draft,
  columns: draft.columns.map(column => (column.column === name ? { ...column, locale } : column))
});

/** Attributes by the group they are shown in, by their place in the draft. */
export const attributesByGroup = (draft: ModelDraft) => {
  const listed = draft.attributes.map((attribute, index) => ({ attribute, index }));
  return {
    groups: draft.groups.map((group, index) => ({
      group,
      index,
      attributes: listed.filter(({ attribute }) => attribute.groups[0] === group.code)
    })),
    /** In the workspace already, where the file needs them */
    unchanged: listed.filter(({ attribute }) => attribute.groups.length === 0)
  };
};
