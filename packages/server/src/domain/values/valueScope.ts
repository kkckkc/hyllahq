import type { DatabaseAdapter } from '../../db/database';

/**
 * Where a value applies. `''` means not scoped by it. A value is shared, for one catalog or for one
 * channel, so `catalog` and `channel` are never both set on a stored value. When reading for a
 * channel, `catalog` is the catalog the channel belongs to.
 */
export type ValueScope = { locale: string; catalog: string; channel: string };

/** Whether two values are at the same locale, catalog and channel. */
export const sameScope = (a: ValueScope, b: ValueScope) =>
  a.locale === b.locale && a.catalog === b.catalog && a.channel === b.channel;

/** A scope as one string; also the key of a value in `entity_resolved`. */
export const scopeKey = ({ locale, catalog, channel }: ValueScope) =>
  `${locale}|${catalog}|${channel}`;

export const parseScopeKey = (key: string): ValueScope => {
  const [locale = '', catalog = '', channel = ''] = key.split('|');
  return { locale, catalog, channel };
};

/** The scope of an address whose parts may be left out. */
export const scopeOfAddress = ({
  locale = '',
  catalog = '',
  channel = ''
}: Partial<ValueScope>): ValueScope => ({ locale, catalog, channel });

/**
 * The catalog each scope's values belong to: the one it names or, for a channel, the one the channel
 * is in; `''` for shared values and channels outside any catalog. Reads the channels once.
 */
export const loadCatalogOf = async (db: DatabaseAdapter, workspaceId: string) => {
  const channels = new Map(
    (await db.locales.listChannels(workspaceId)).map(channel => [
      channel.code,
      channel.catalog_code ?? ''
    ])
  );
  return ({ catalog = '', channel = '' }: Partial<ValueScope>) =>
    channel === '' ? catalog : (channels.get(channel) ?? '');
};
export type CatalogOf = Awaited<ReturnType<typeof loadCatalogOf>>;

/** The catalog whose content a scope shows: its own or, for a channel, the one the channel is in. */
export const effectiveCatalog = async (
  db: DatabaseAdapter,
  workspaceId: string,
  { catalog = '', channel = '' }: Partial<ValueScope>
) =>
  channel === ''
    ? catalog
    : ((await db.locales.getChannel(workspaceId, channel))?.catalog_code ?? '');

/** Where the source of a translation is looked for: at its own scope or a wider one. */
export const sourceScope = async (
  db: DatabaseAdapter,
  workspaceId: string,
  locale: string,
  scope: Partial<Pick<ValueScope, 'catalog' | 'channel'>>
): Promise<ValueScope> => ({
  locale,
  catalog: await effectiveCatalog(db, workspaceId, scope),
  channel: scope.channel ?? ''
});
