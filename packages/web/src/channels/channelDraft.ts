import { applicableMapping, overridesFor } from '@hyllahq/api-types/channelMappings';
import type { ChannelAttributeMapping, ChannelTemplate } from '@hyllahq/api-types/channelsContract';
import type { PassportAccessLevel } from '@hyllahq/api-types/passportAccess';
import { TEMPLATE_LIMIT_MAX } from '@hyllahq/api-types/templateLimit';
import { t } from '../i18n/i18n';
import { type LimitDraft, limitDraft, limitOf, NO_LIMIT } from '../lib/templateLimitDraft';
import { templateProblem } from '../lib/templateProblem';

/** How deep a channel can be set to send, when it is not deeper already. */
const DEEPEST_LEVEL = 5;

/** The variant levels to choose from: the main product as 0, then its variants. */
export const levelChoices = (current: number | null) =>
  Array.from({ length: Math.max(DEEPEST_LEVEL, current ?? 0) + 1 }, (_, level) => level);

/** A variant level, numbered as those of an entity type: the main product is the first. */
export const describeLevel = (level: number | null) =>
  level === null || level === 0
    ? t('channels.levelMain')
    : t('channels.levelVariants', { level: level + 1 });

export const TREE_ROLE_LABELS = {
  get navigation() {
    return t('channels.treeNavigation');
  },
  get classification() {
    return t('channels.treeClassification');
  }
};

/** The trees a channel in the catalog can use: its own and those of the whole workspace. */
export const eligibleTrees = <T extends { catalog_code: string | null }>(
  trees: readonly T[],
  catalogCode: string | null
) => trees.filter(tree => tree.catalog_code === null || tree.catalog_code === catalogCode);

/** The first tree and role that no link uses yet, or null when there is none. */
export const nextTreeLink = (
  links: readonly { tree_code: string; role: string }[],
  treeCodes: readonly string[]
) => {
  for (const tree_code of treeCodes) {
    for (const role of ['navigation', 'classification'] as const) {
      if (!links.some(link => link.tree_code === tree_code && link.role === role)) {
        return { tree_code, role };
      }
    }
  }
  return null;
};

/** Currency codes typed into the form, separated by commas or spaces. Blank means any currency. */
export const parseCurrencies = (text: string) => {
  const codes = text
    .split(/[\s,]+/)
    .map(code => code.trim().toUpperCase())
    .filter(code => code !== '');
  const bad = codes.find(code => !/^[A-Z]{3}$/.test(code));
  if (bad !== undefined) {
    return { codes: [], problem: t('channels.notACurrency', { code: bad }) };
  }
  return { codes: [...new Set(codes)].sort(), problem: null };
};

/** The key of what applies to every locale without an override of its own. */
export const DEFAULT = '';

export type ValueEntry = { id: string; from: string; to: string };

export type MappingDraft = {
  attribute_id: string;
  target_field: string;
  /** Blank keeps the unit of each value */
  unit: string;
  decimals: string;
  /** The value map of each locale, the default under `''` */
  maps: Record<string, ValueEntry[]>;
  /** Who sees the attribute in the channel's passport */
  passport_access: PassportAccessLevel;
};

export type TemplateDraft = {
  target_field: string;
  /** The template of each locale, the default under `''` */
  texts: Record<string, string>;
  /** The most the field can hold, in every locale */
  limit: LimitDraft;
};

export type DraftAttribute = { id: string; code: string; type: string; config?: unknown };

export const emptyMapping = (): MappingDraft => ({
  attribute_id: '',
  target_field: '',
  unit: '',
  decimals: '',
  maps: {},
  passport_access: 'public'
});

export const emptyTemplate = (): TemplateDraft => ({
  target_field: '',
  texts: {},
  limit: NO_LIMIT
});

const entriesOf = (map: Record<string, string>) =>
  Object.entries(map).map(([from, to]) => ({ id: crypto.randomUUID(), from, to }));

export const mappingDraft = (mapping: ChannelAttributeMapping): MappingDraft => ({
  attribute_id: mapping.attribute_id,
  target_field: mapping.target_field,
  unit: mapping.unit ?? '',
  decimals: String(mapping.decimals ?? ''),
  maps: Object.fromEntries(
    Object.entries({ ...mapping.locale_value_maps, [DEFAULT]: mapping.value_map }).map(
      ([locale, map]) => [locale, entriesOf(map)]
    )
  ),
  passport_access: mapping.passport_access
});

export const templateDraft = (template: ChannelTemplate): TemplateDraft => ({
  target_field: template.target_field,
  texts: { ...template.locale_templates, [DEFAULT]: template.template },
  limit: limitDraft(template.limit)
});

/** The entries with both sides filled in, as a value map. */
const toMap = (entries: readonly ValueEntry[] = []) =>
  Object.fromEntries(
    entries.filter(({ from, to }) => from !== '' && to !== '').map(({ from, to }) => [from, to])
  );

/** The overrides that have something in them. */
const overridesOf = <T>(all: Record<string, T>, filled: (value: T) => boolean) =>
  Object.fromEntries(
    Object.entries(all).filter(([locale, value]) => locale !== DEFAULT && filled(value))
  );

/**
 * The mappings to save: rows without an attribute or a field name are dropped, names trimmed, and
 * settings the attribute or the workspace's locales can no longer take are left out.
 */
export const cleanMappings = (
  rows: readonly MappingDraft[],
  attributes: readonly DraftAttribute[],
  locales: ReadonlySet<string>
) => {
  const types = new Map(attributes.map(attribute => [attribute.id, attribute.type]));
  return rows
    .filter(row => row.attribute_id !== '' && row.target_field.trim() !== '')
    .map(row => {
      const mapping = {
        attribute_id: row.attribute_id,
        target_field: row.target_field.trim(),
        unit: row.unit === '' ? null : row.unit,
        decimals: row.unit === '' || row.decimals.trim() === '' ? null : Number(row.decimals),
        value_map: toMap(row.maps[DEFAULT]),
        locale_value_maps: overridesOf(
          Object.fromEntries(
            Object.entries(row.maps).map(([locale, entries]) => [locale, toMap(entries)])
          ),
          map => Object.keys(map).length > 0
        ),
        passport_access: row.passport_access
      };
      const type = types.get(row.attribute_id);
      // Until the attributes are known, nothing is judged
      return type === undefined ? mapping : applicableMapping(mapping, type, locales);
    });
};

export const cleanTemplates = (rows: readonly TemplateDraft[], locales: ReadonlySet<string>) =>
  rows
    .map(row => ({
      target_field: row.target_field.trim(),
      template: row.texts[DEFAULT] ?? '',
      locale_templates: overridesFor(
        overridesOf(row.texts, text => text.trim() !== ''),
        locales
      ),
      // One that is not a length is a problem of its own
      ...limitOf(row.limit)
    }))
    .filter(row => row.target_field !== '' && row.template.trim() !== '');

const hasSettings = (row: MappingDraft) =>
  row.unit !== '' || Object.values(row.maps).some(entries => Object.keys(toMap(entries)).length);

/**
 * Explains why the mappings and templates cannot be saved, or null. An attribute is mapped once,
 * and a field name is used once.
 */
export const mappingProblem = (
  rows: readonly MappingDraft[],
  templates: readonly TemplateDraft[],
  attributes: readonly DraftAttribute[]
) => {
  const mapped = new Set<string>();
  const fields = new Set<string>();
  const taken = (field: string) => {
    if (fields.has(field)) return true;
    fields.add(field);
    return false;
  };

  for (const row of rows) {
    const field = row.target_field.trim();
    if (row.attribute_id === '') continue;
    if (field === '') {
      if (hasSettings(row)) return t('channels.fieldNameMissing');
      continue;
    }
    if (mapped.has(row.attribute_id)) return t('channels.mappedOnce');
    mapped.add(row.attribute_id);
    if (taken(field)) return t('channels.fieldNameTwice', { field });
    if (row.unit !== '' && !/^\s*[0-6]?\s*$/.test(row.decimals)) return t('channels.decimalsRule');
    for (const entries of Object.values(row.maps)) {
      const seen = new Set<string>();
      for (const { from } of entries) {
        if (from === '') continue;
        if (seen.has(from)) return t('channels.valueTwice', { value: from });
        seen.add(from);
      }
    }
  }

  for (const { target_field, texts, limit } of templates) {
    const field = target_field.trim();
    const filled = Object.values(texts).filter(text => text.trim() !== '');
    if (field === '' && filled.length === 0) continue;
    if (field === '' || (texts[DEFAULT] ?? '').trim() === '') {
      return t('channels.templateIncomplete');
    }
    if (taken(field)) return t('channels.fieldNameTwice', { field });
    for (const text of filled) {
      const problem = templateProblem(text, attributes);
      if (problem !== null) return t('templates.inField', { field, problem });
    }
    if (limitOf(limit) === null) {
      const problem = t('templates.limitInvalid', { max: TEMPLATE_LIMIT_MAX });
      return t('templates.inField', { field, problem });
    }
  }
  return null;
};

/** The fields with one of them changed, by the name it had, or added when it had none. */
export const withField = <T extends { target_field: string }>(
  fields: readonly T[],
  original: string | null,
  field: T
) =>
  original === null
    ? [...fields, field]
    : fields.map(one => (one.target_field === original ? field : one));

/** Where the value of a field comes from: one attribute, or a template of several. */
export type FieldKind = 'mapping' | 'template';

export type FieldDrafts = {
  mappings: readonly MappingDraft[];
  templates: readonly TemplateDraft[];
};

const placed = <T extends { target_field: string }>(
  fields: readonly T[],
  original: string | null,
  field: T | null
) =>
  field === null
    ? fields.filter(one => one.target_field !== original)
    : withField(fields, original, field);

/** The fields with the draft in place of the original, which can have been of the other kind. */
export const withDraft = (
  { mappings, templates }: FieldDrafts,
  original: { kind: FieldKind; field: string } | null,
  draft: { kind: 'mapping'; mapping: MappingDraft } | { kind: 'template'; template: TemplateDraft }
) => {
  const nameIn = (kind: FieldKind) => (original?.kind === kind ? original.field : null);
  return {
    mappings: placed(mappings, nameIn('mapping'), draft.kind === 'mapping' ? draft.mapping : null),
    templates: placed(
      templates,
      nameIn('template'),
      draft.kind === 'template' ? draft.template : null
    )
  };
};
