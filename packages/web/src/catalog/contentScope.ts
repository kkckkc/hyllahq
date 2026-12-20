import { unscoped } from '@hyllahq/api-types/valuesContract';
import { t } from '../i18n/i18n';

/**
 * Whose content is meant: a catalog's, a channel's, or with `*` for both the values that all of
 * them share. Never a catalog and a channel at once.
 */
export type ContentScope = { catalog: string; channel: string };

type Named = { code: string; label: string };

export const sharedScope: ContentScope = { catalog: unscoped, channel: unscoped };

export const catalogScope = (code: string): ContentScope => ({ catalog: code, channel: unscoped });
export const channelScope = (code: string): ContentScope => ({ catalog: unscoped, channel: code });

// Some contracts leave out a locale, catalog or channel with '' instead of `*`
const isSet = (code: string) => code !== unscoped && code !== '';

/** The scope as one string, for the value of a choice; a catalog and a channel can share a code. */
export const scopeId = ({ catalog, channel }: ContentScope) =>
  isSet(catalog) ? `catalog:${catalog}` : isSet(channel) ? `channel:${channel}` : unscoped;

export const scopeFromId = (id: string): ContentScope => {
  const code = id.slice(id.indexOf(':') + 1);
  if (id.startsWith('catalog:')) return catalogScope(code);
  return id.startsWith('channel:') ? channelScope(code) : sharedScope;
};

const labelOf = (code: string, list: readonly Named[]) =>
  list.find(candidate => candidate.code === code)?.label ?? code;

/** The scope in words. Without the catalogs and channels it goes by their codes. */
export const scopeName = (
  { catalog, channel }: ContentScope,
  catalogs: readonly Named[] = [],
  channels: readonly Named[] = []
) => {
  if (isSet(catalog)) return t('catalog.catalogContent', { catalog: labelOf(catalog, catalogs) });
  return isSet(channel) ? labelOf(channel, channels) : t('catalog.sharedContent');
};

/** What can be picked to read or write content for: shared values, then catalogs and channels. */
export const scopeChoices = (catalogs: readonly Named[], channels: readonly Named[]) =>
  [
    sharedScope,
    ...catalogs.map(catalog => catalogScope(catalog.code)),
    ...channels.map(channel => channelScope(channel.code))
  ].map(scope => ({
    value: scopeId(scope),
    label: scopeName(scope, catalogs, channels),
    scope
  }));

/** Where a value is set, a part each for its locale and its scope; nothing for what is shared. */
export const placeParts = (
  { locale, ...scope }: ContentScope & { locale: string },
  catalogs?: readonly Named[],
  channels?: readonly Named[]
) => [
  ...(isSet(locale) ? [locale] : []),
  ...(scopeId(scope) === unscoped ? [] : [scopeName(scope, catalogs, channels)])
];

/** The catalog a value set at the scope belongs to, '' when shared; see `Resource.valueCatalog`. */
export const valueCatalogOf = (
  { catalog, channel }: ContentScope,
  channels: readonly { code: string; catalog_code: string | null }[]
) =>
  isSet(catalog)
    ? catalog
    : (channels.find(candidate => candidate.code === channel)?.catalog_code ?? '');
