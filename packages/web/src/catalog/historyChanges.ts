import { placeParts } from './contentScope';
import { t } from '../i18n/i18n';
import type {
  HistoryChange,
  HistoryListItem,
  HistoryStateItem,
  HistorySummary
} from '@hyllahq/api-types/historyContract';
import { type EntityStatus, entityStatuses } from '@hyllahq/api-types/recordBasics';
import { plainText } from '@hyllahq/api-types/quality';
import { statusLabel } from './statusLabel';
import { formatValue } from '../audit/auditDiff';
import {
  formatStoredValue,
  referencedIds,
  type NameResolvers,
  type ValueAttribute
} from '../attributeTypes/formatStoredValue';

export type ChangeLine = {
  kind: HistoryChange['kind'];
  /** What changed, readable */
  label: string;
  before: string | undefined;
  after: string | undefined;
};

export type Names = {
  attribute: (id: string) => string;
  /** The definition of an attribute, so that its values read by their type */
  attributeOf?: (id: string) => ValueAttribute | undefined;
  /** The names of the records and assets that values and relations point at */
  resolve?: NameResolvers;
  family?: (id: string) => string | undefined;
};

/** The attribute that an `attribute|locale|catalog|channel|source` key points at. */
export const attributeIdOf = (key: string) => key.split('|')[0] ?? '';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A candidate as stored in a version: its value, with the state when it is not active. */
const shownValue = (
  value: unknown,
  quoteText: boolean,
  attribute: ValueAttribute | undefined,
  resolve: NameResolvers | undefined
): string | undefined => {
  if (value == null) return undefined;
  if (!isRecord(value)) return formatValue(value);
  const stored = value['value'];
  const text =
    quoteText && typeof stored === 'string'
      ? JSON.stringify(stored)
      : formatStoredValue(stored, attribute, resolve);
  return value['state'] === 'active' ? text : `${text} (${String(value['state'])})`;
};

const shownRelation = (value: unknown, resolve: NameResolvers | undefined): string | undefined => {
  if (!isRecord(value)) return undefined;
  const nameOf = (id: unknown) => resolve?.entity?.(String(id)) ?? String(id);
  return `${String(value['type_code'])}: ${nameOf(value['source_entity_id'])} → ${nameOf(value['target_entity_id'])}`;
};

/**
 * The records and assets that a version's changes point at, whose names History shows in place of
 * their ids.
 */
export const referencedRecords = (
  changes: readonly HistoryChange[],
  attributeOf: (id: string) => ValueAttribute | undefined
) => {
  const entity: string[] = [];
  const asset: string[] = [];
  for (const { kind, target_key: key, old_value: old, new_value: next } of changes) {
    for (const value of [old, next]) {
      if (kind === 'relation' && isRecord(value)) {
        entity.push(String(value['source_entity_id']), String(value['target_entity_id']));
      }
      const held = kind === 'value' && isRecord(value) ? value['value'] : undefined;
      const found = kind === 'value' ? referencedIds(held, attributeOf(attributeIdOf(key))) : null;
      if (found) {
        entity.push(...found.entity);
        asset.push(...found.asset);
      }
    }
  }
  return { entity, asset };
};

const shownCategory = (value: unknown): string | undefined =>
  isRecord(value) ? `${String(value['tree_code'])} / ${String(value['label'])}` : undefined;

/** What was decided for the record in a smart category, whatever its criteria say. */
const shownOverride = (value: unknown): string | undefined =>
  isRecord(value)
    ? `${value['override'] === 'pin' ? t('categories.pinned') : t('categories.excluded')} · ${shownCategory(value)}`
    : undefined;

const present = (value: unknown, text: string | undefined) => (value == null ? undefined : text);

/**
 * A linked asset as a version holds it: its name when it was written, the role it is in and the
 * channels it is limited to, if any.
 */
const shownAsset = (value: unknown): string | undefined => {
  if (!isRecord(value)) return undefined;
  const name = String(value['asset_name'] ?? value['asset_id']);
  const role = String(value['role']).replaceAll('_', ' ');
  const channels = Array.isArray(value['channels']) ? value['channels'] : [];
  return channels.length === 0
    ? t('catalog.assetAsRole', { name, role })
    : t('catalog.assetAsRoleOnly', {
        name,
        role,
        channels: channels.join(', ')
      });
};

/** What an `attribute|locale|catalog|channel|source` key points at, readable. */
const addressLabel = (key: string, names: Names) => {
  const [attribute = '', locale = '', catalog = '', channel = '', source = ''] = key.split('|');
  const scope = [
    ...placeParts({ locale, catalog, channel }),
    ...(source === '' || source === 'ui' ? [] : [source])
  ].join(', ');
  return scope ? `${names.attribute(attribute)} (${scope})` : names.attribute(attribute);
};

/** A conflict as a version holds it: its status and, once decided, the two values it was about. */
const shownConflict = (
  value: unknown,
  attribute: ValueAttribute | undefined,
  resolve: NameResolvers | undefined
): string | undefined => {
  if (!isRecord(value)) return undefined;
  if (value['status'] === 'open') return t('catalog.conflictOpen');
  const manual = formatStoredValue(value['manual_value'], attribute, resolve);
  const upstream = formatStoredValue(value['upstream_value'], attribute, resolve);
  return t('catalog.dismissedConflict', { manual, upstream });
};

/** How a record is set in a catalog: in it, kept out, or in it by its conditions. */
const catalogState = (state: unknown) =>
  state === false
    ? t('catalog.assortmentExclude')
    : state === 'rule'
      ? t('catalog.inCatalogByRule')
      : t('catalog.inCatalog');

const FIELD_LABELS: Record<string, () => string> = {
  status: () => t('common.status'),
  family_id: () => t('common.family'),
  parent_id: () => t('catalog.parentRecord')
};

/** What a field of the record holds: the status in words, and what an id points at by its name. */
const shownField = (field: string, value: unknown, names: Names): string => {
  if (typeof value === 'string') {
    if (field === 'status' && (entityStatuses as readonly string[]).includes(value)) {
      return statusLabel(value as EntityStatus);
    }
    if (field === 'family_id') return names.family?.(value) ?? value;
    if (field === 'parent_id') return names.resolve?.entity?.(value) ?? value;
  }
  return formatValue(value);
};

/** One change as a line of text. A created or removed target has no before or no after. */
export const describeChange = (change: HistoryChange, names: Names): ChangeLine => {
  const { kind, target_key: key, old_value: old, new_value: next } = change;
  const attribute = names.attributeOf?.(attributeIdOf(key));
  const resolve = names.resolve;
  switch (kind) {
    case 'value': {
      const typeChanged =
        isRecord(old) && isRecord(next) && typeof old['value'] !== typeof next['value'];
      return {
        kind,
        label: addressLabel(key, names),
        before: shownValue(old, typeChanged, attribute, resolve),
        after: shownValue(next, typeChanged, attribute, resolve)
      };
    }
    case 'conflict':
      return {
        kind,
        label: t('catalog.conflict', {
          addressLabel: addressLabel(key, names)
        }),
        before: shownConflict(old, attribute, resolve),
        after: shownConflict(next, attribute, resolve)
      };
    case 'field':
      return {
        kind,
        label: FIELD_LABELS[key]?.() ?? key.replace(/_id$/, '').replaceAll('_', ' '),
        before: present(old, shownField(key, old, names)),
        after: present(next, shownField(key, next, names))
      };
    case 'catalog':
      return {
        kind,
        label: t('catalog.catalog2', { key }),
        before: present(old, catalogState(old)),
        after: present(next, catalogState(next))
      };
    case 'relation':
      return {
        kind,
        label: t('catalog.relation'),
        before: shownRelation(old, resolve),
        after: shownRelation(next, resolve)
      };
    case 'category':
      return {
        kind,
        label: t('catalog.category'),
        before: shownCategory(old),
        after: shownCategory(next)
      };
    case 'category_override':
      return {
        kind,
        label: t('categories.override'),
        before: shownOverride(old),
        after: shownOverride(next)
      };
    case 'asset':
      return {
        kind,
        label: t('catalog.asset'),
        before: shownAsset(old),
        after: shownAsset(next)
      };
    case 'asset_alt': {
      const [, locale = ''] = key.split('|');
      const name = String(
        (isRecord(next) ? next['asset_name'] : isRecord(old) ? old['asset_name'] : '') ?? ''
      );
      return {
        kind,
        label:
          name === ''
            ? t('catalog.altTextLabel', { locale })
            : t('catalog.altTextLabelNamed', { locale, name }),
        before: isRecord(old) ? String(old['text']) : undefined,
        after: isRecord(next) ? String(next['text']) : undefined
      };
    }
    case 'asset_hidden':
      return {
        kind,
        label: t('catalog.inheritedAsset'),
        before: present(old, `${shownAsset(old)} (hidden)`),
        after: present(next, `${shownAsset(next)} (hidden)`)
      };
    case 'identifier': {
      const [system = '', identifier = ''] = key.split('|');
      return {
        kind,
        label: t('catalog.identifierIn', { system }),
        before: present(old, identifier),
        after: present(next, identifier)
      };
    }
  }
};

/** The kinds of change that go by one name whatever they are about, by that name. */
const KIND_LABELS: Partial<Record<HistoryChange['kind'], () => string>> = {
  conflict: () => t('catalog.conflict', { addressLabel: '' }),
  catalog: () => t('catalog.catalog2', { key: '' }),
  relation: () => t('catalog.relation'),
  category: () => t('catalog.category'),
  category_override: () => t('categories.override'),
  asset: () => t('catalog.asset'),
  asset_alt: () => t('catalog.altTextLabel', { locale: '' }),
  asset_hidden: () => t('catalog.inheritedAsset'),
  identifier: () => t('catalog.identifierIn', { system: '' })
};

/**
 * The kinds of change, and fields of the record as `field:<name>`, whose name in the language of
 * the user matches the text. The server filters by field but does not know these names.
 */
export const matchingKinds = (text: string): string[] => {
  const sought = text.trim().toLowerCase();
  if (sought === '') return [];
  return [
    ...Object.entries(KIND_LABELS),
    ...Object.entries(FIELD_LABELS).map(([field, label]) => [`field:${field}`, label] as const)
  ]
    .filter(([, label]) => label().toLowerCase().includes(sought))
    .map(([kind]) => kind);
};

const SUMMARY_TEXT: Record<HistorySummary['action'], (label: string) => string> = {
  added: label => t('catalog.summaryAdded', { label }),
  changed: label => t('catalog.summaryChanged', { label }),
  removed: label => t('catalog.summaryRemoved', { label })
};

/** What a version did in one line, such as "Edited Title (sv_SE) · +2 more". */
export const describeSummary = (
  { summary, change_count }: Pick<HistoryListItem, 'summary' | 'change_count'>,
  names: Names
): string => {
  if (summary.length === 0) return t('catalog.changeCount', { count: change_count });
  // A new record sets all of its fields at once, which says less than that it is new
  const created = summary.some(
    item => item.kind === 'field' && item.target_key === 'entity_type_id' && item.action === 'added'
  );
  if (created) return t('catalog.summaryCreated');
  const more = change_count - summary.length;
  return [
    ...summary.map(({ kind, target_key, action }) =>
      SUMMARY_TEXT[action](
        describeChange({ kind, target_key, old_value: null, new_value: null }, names).label
      )
    ),
    ...(more > 0 ? [t('catalog.summaryMore', { count: more })] : [])
  ].join(' · ');
};

/** The rows of a table value, a line each: `Material: Wool, Share: 80`. */
const tableLines = (rows: unknown[], config: unknown): string => {
  const columns = isRecord(config) && Array.isArray(config['columns']) ? config['columns'] : [];
  return rows
    .filter(isRecord)
    .map(row =>
      columns
        .filter(isRecord)
        .filter(column => row[String(column['code'])] !== undefined)
        .map(column => {
          const cell = formatStoredValue(row[String(column['code'])], {
            type: String(column['kind']),
            config: column
          });
          return `${String(column['label'] ?? column['code'])}: ${cell}`;
        })
        .join(', ')
    )
    .join('\n');
};

/**
 * One thing a version held, as a label and its text. Unlike in a list of changes, where one line
 * is enough, rich text and tables are written out in full.
 */
export const describeStateItem = (
  { kind, target_key, value }: HistoryStateItem,
  names: Names
): { label: string; text: string } => {
  const { label, after = '' } = describeChange(
    { kind, target_key, old_value: null, new_value: value },
    names
  );
  if (kind !== 'value' || !isRecord(value)) return { label, text: after };
  const attribute = names.attributeOf?.(attributeIdOf(target_key));
  const stored = value['value'];
  const full =
    attribute?.type === 'rich_text' && typeof stored === 'string'
      ? plainText(stored)
      : attribute?.type === 'table' && Array.isArray(stored)
        ? tableLines(stored, attribute.config)
        : undefined;
  if (full === undefined) return { label, text: after };
  return {
    label,
    text: value['state'] === 'active' ? full : `${full} (${String(value['state'])})`
  };
};
