import { placeParts } from './contentScope';
import { t } from '../i18n/i18n';
import type { HistoryChange } from '@hyllahq/api-types/historyContract';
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

type Names = {
  attribute: (id: string) => string;
  /** The definition of an attribute, so that its values read by their type */
  attributeOf?: (id: string) => ValueAttribute | undefined;
  /** The names of the records and assets that values and relations point at */
  resolve?: NameResolvers;
};

/** The attribute that an `attribute|locale|catalog|channel|source` key points at. */
const attributeIdOf = (key: string) => key.split('|')[0] ?? '';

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
        label: key.replace(/_id$/, '').replaceAll('_', ' '),
        before: present(old, formatValue(old)),
        after: present(next, formatValue(next))
      };
    case 'catalog':
      return {
        kind,
        label: t('catalog.catalog2', { key }),
        before: present(
          old,
          old === false ? t('catalog.assortmentExclude') : t('catalog.inCatalog')
        ),
        after: present(
          next,
          next === false ? t('catalog.assortmentExclude') : t('catalog.inCatalog')
        )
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
