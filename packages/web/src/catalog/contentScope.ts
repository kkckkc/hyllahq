import { unscoped } from '@hyllahq/api-types/valuesContract';
import { t } from '../i18n/i18n';

/**
 * Whose content is meant: a catalog's, a channel's, or with `*` for both the values that all of
 * them share. Never a catalog and a channel at once.
 */
export type ContentScope = { catalog: string; channel: string };

type Named = { code: string; label: string };
/** A channel with the catalog it is in, if any. */
export type NamedChannel = Named & { catalog_code: string | null };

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

/** A channel in words, with the catalog it is in when that is among the catalogs. */
export const channelName = (channel: NamedChannel, catalogs: readonly Named[] = []) => {
  const catalog = catalogs.find(candidate => candidate.code === channel.catalog_code);
  return catalog === undefined ? channel.label : `${channel.label} · ${catalog.label}`;
};

/** The channels by the catalog they are in, in the order of the catalogs; those in none come last. */
export const channelGroups = <C extends NamedChannel>(
  catalogs: readonly Named[],
  channels: readonly C[]
): { catalog: Named | null; channels: C[] }[] => {
  const codes = new Set(catalogs.map(catalog => catalog.code));
  return [
    ...catalogs.map(catalog => ({
      catalog,
      channels: channels.filter(channel => channel.catalog_code === catalog.code)
    })),
    {
      catalog: null,
      channels: channels.filter(
        channel => channel.catalog_code === null || !codes.has(channel.catalog_code)
      )
    }
  ].filter(group => group.channels.length > 0);
};

export type ScopeChoice = {
  value: string;
  /** The name in a list, where the choice above tells the catalog of a nested channel */
  label: string;
  /** The name on its own, with the catalog of a channel */
  fullLabel: string;
  /** Whether it is a channel listed below its catalog, whose content it takes over */
  nested: boolean;
  /** Whether it only shows which catalog the channels below it are in */
  disabled: boolean;
  scope: ContentScope;
};

/**
 * What can be picked to read or write content for: shared values, then each catalog followed by its
 * channels, then the channels that are in none of the catalogs. The other catalogs are those whose
 * content cannot be picked, such as the ones a record is not in; they are listed for their channels.
 */
export const scopeChoices = (
  catalogs: readonly Named[],
  channels: readonly NamedChannel[],
  otherCatalogs: readonly Named[] = []
): ScopeChoice[] => {
  const codes = new Set(catalogs.map(catalog => catalog.code));
  const others = otherCatalogs.filter(catalog => !codes.has(catalog.code));
  const known = [...catalogs, ...others];
  const ofChannel = (channel: NamedChannel, nested: boolean): ScopeChoice => ({
    value: scopeId(channelScope(channel.code)),
    label: channel.label,
    fullLabel: channelName(channel, known),
    nested,
    disabled: false,
    scope: channelScope(channel.code)
  });
  const ofScope = (scope: ContentScope, label: string): ScopeChoice => ({
    value: scopeId(scope),
    label,
    fullLabel: label,
    nested: false,
    disabled: false,
    scope
  });

  return [
    ofScope(sharedScope, t('catalog.sharedContent')),
    ...catalogs.flatMap(catalog => [
      ofScope(
        catalogScope(catalog.code),
        t('catalog.allChannelsOfCatalog', { catalog: catalog.label })
      ),
      ...channels
        .filter(channel => channel.catalog_code === catalog.code)
        .map(channel => ofChannel(channel, true))
    ]),
    ...channelGroups(
      others,
      channels.filter(channel => channel.catalog_code === null || !codes.has(channel.catalog_code))
    ).flatMap(group => [
      ...(group.catalog === null
        ? []
        : [
            {
              ...ofScope(
                catalogScope(group.catalog.code),
                t('catalog.recordNotInCatalog', { catalog: group.catalog.label })
              ),
              disabled: true
            }
          ]),
      ...group.channels.map(channel => ofChannel(channel, group.catalog !== null))
    ])
  ];
};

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
