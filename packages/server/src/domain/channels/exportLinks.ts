import { dateOf } from '@hyllahq/api-types/assetRights';
import type { Access } from '@hyllahq/api-types/permissions';
import type { DatabaseAdapter } from '../../db/database';
import { publicImagePath } from '../assets/publicImages';
import { reachedSearch } from '../entities/searchReach';
import { nameRecords } from '../readiness/channelIssues';
import type { ExportedEntity, ExportShaping } from '../variants/flattenExport';
import { visibleTo } from '../workspace/recordAccess';

/**
 * A link to a record or an asset as it is when a row is made. `url` is a path below the URL of the
 * app. Nothing may be sent about one that is `hidden`: it is gone, or out of reach of who the row is
 * made for.
 */
export type SentLink = {
  id: string;
  name?: string;
  identifier?: string;
  url?: string;
  hidden?: true;
};

/** The links of a row, by the field they are in. */
export type SentLinks = Record<string, SentLink | SentLink[]>;

type LinkKind = 'record' | 'asset';

/** How many records or assets are asked for at a time. */
const BATCH = 1000;

const KINDS: Record<string, LinkKind> = { entity_reference: 'record', asset_reference: 'asset' };

/** The fields of the channel that hold links. */
export const linkFieldsOf = ({
  channel,
  attributes
}: Pick<ExportShaping, 'channel' | 'attributes'>): ReadonlyMap<string, LinkKind> => {
  const mapped = new Map(
    channel.attribute_mappings.map(({ attribute_id, target_field }) => [attribute_id, target_field])
  );
  // A template owns its field
  const templated = new Set(channel.templates.map(({ target_field }) => target_field));
  return new Map(
    [...attributes].flatMap(([id, { type }]) => {
      const kind = KINDS[type];
      const field = mapped.get(id) ?? id;
      return kind === undefined || templated.has(field) ? [] : [[field, kind] as const];
    })
  );
};

const batchesOf = (ids: Iterable<string>) => {
  const all = [...ids];
  return Array.from({ length: Math.ceil(all.length / BATCH) }, (_, index) =>
    all.slice(index * BATCH, (index + 1) * BATCH)
  );
};

/** The records as links. A variant without a name has that of the nearest record above it. */
const recordLinks = async (
  db: DatabaseAdapter,
  { channel, locales }: ExportShaping,
  ids: Iterable<string>,
  access: Access | undefined
) => {
  const workspaceId = channel.workspace_id;
  const links = new Map<string, SentLink>();
  const reach =
    access === undefined
      ? undefined
      : (await reachedSearch(db, access, workspaceId, {})).value_reach;
  const scope = { locales, catalog: channel.catalog_code ?? '', channel: channel.code };
  for (const batch of batchesOf(ids)) {
    const found = await db.entities.getEntities(workspaceId, batch);
    const visible = access === undefined ? found : await visibleTo(db, access, found);
    const named = await nameRecords(
      db,
      workspaceId,
      visible.map(({ id }) => id),
      { reach },
      scope
    );
    const names = new Map(visible.map(({ id }) => [id, named(id).title]));
    /** The records still without a name, by the one above them that is asked next */
    let nameless = visible.flatMap(({ id, parent_id }) =>
      names.get(id) === null && parent_id !== null ? [{ id, parent: parent_id }] : []
    );
    while (nameless.length > 0) {
      const parents = [...new Set(nameless.map(({ parent }) => parent))];
      const [above, titled] = await Promise.all([
        db.entities.getEntities(workspaceId, parents),
        nameRecords(db, workspaceId, parents, { reach }, scope)
      ]);
      const parentOf = new Map(above.map(({ id, parent_id }) => [id, parent_id]));
      nameless = nameless.flatMap(({ id, parent }) => {
        const { title } = titled(parent);
        const next = parentOf.get(parent) ?? null;
        if (title !== null) names.set(id, title);
        return title === null && next !== null ? [{ id, parent: next }] : [];
      });
    }
    for (const { id } of visible) {
      const name = names.get(id) ?? null;
      const { identifier } = named(id);
      links.set(id, {
        id,
        ...(name === null ? {} : { name }),
        ...(identifier === null ? {} : { identifier })
      });
    }
  }
  return links;
};

/** The assets as links, with a URL for images that the channel has public links to. */
const assetLinks = async (
  db: DatabaseAdapter,
  { channel, images }: ExportShaping,
  ids: Iterable<string>
) => {
  const workspaceId = channel.workspace_id;
  const today = dateOf(new Date());
  const links = new Map<string, SentLink>();
  for (const batch of batchesOf(ids)) {
    const assets = await db.assets.getAssets(workspaceId, batch);
    const linkable =
      images === null
        ? []
        : assets
            .filter(
              ({ kind, expires_at }) =>
                kind === 'image' && (expires_at === null || expires_at >= today)
            )
            .map(({ id }) => id);
    const renditions =
      linkable.length === 0
        ? []
        : await db.assetDelivery.listRenditions(workspaceId, {
            assetIds: linkable,
            channel: channel.code
          });
    // That of an earlier file works until the image is rendered again
    const urls = new Map(
      renditions
        .filter(row => row.rendition_code === images?.rendition)
        .map(row => [row.asset_id, publicImagePath(workspaceId, row)])
    );
    for (const { id } of assets) {
      const url = urls.get(id);
      links.set(id, url === undefined ? { id } : { id, url });
    }
  }
  return links;
};

const each = <T, R>(value: T | T[], map: (item: T) => R): R | R[] =>
  Array.isArray(value) ? value.map(map) : map(value);

/**
 * What the ids in the fields are links to now, for each of the given sets of fields. Everything is
 * asked for at once, however many sets there are. Without `access` all records can be seen.
 */
export const resolveLinks = async (
  db: DatabaseAdapter,
  shaping: ExportShaping,
  rows: readonly Readonly<Record<string, string | string[]>>[],
  access?: Access
): Promise<SentLinks[]> => {
  const kinds = linkFieldsOf(shaping);
  const ids: Record<LinkKind, Set<string>> = { record: new Set(), asset: new Set() };
  for (const row of rows) {
    for (const [field, value] of Object.entries(row)) {
      const kind = kinds.get(field);
      if (kind !== undefined) for (const id of [value].flat()) ids[kind].add(id);
    }
  }
  const links = {
    record: await recordLinks(db, shaping, ids.record, access),
    asset: await assetLinks(db, shaping, ids.asset)
  };
  return rows.map(row =>
    Object.fromEntries(
      Object.entries(row).flatMap(([field, value]) => {
        const kind = kinds.get(field);
        if (kind === undefined) return [];
        return [[field, each(value, id => links[kind].get(id) ?? { id, hidden: true as const })]];
      })
    )
  );
};

/** The rows with what their links are to, for the files that send more of them than an id. */
export const withLinks = async (
  db: DatabaseAdapter,
  shaping: ExportShaping,
  rows: readonly ExportedEntity[],
  access?: Access,
  /** Only the links in these fields, when given */
  only?: ReadonlySet<string>
): Promise<ExportedEntity[]> => {
  const fields = [...linkFieldsOf(shaping).keys()].filter(field => only?.has(field) ?? true);
  if (fields.length === 0) return [...rows];
  const links = await resolveLinks(
    db,
    shaping,
    rows.map(({ values }) =>
      Object.fromEntries(
        fields.flatMap(field =>
          Object.hasOwn(values, field) ? [[field, values[field] as string | string[]]] : []
        )
      )
    ),
    access
  );
  return rows.map((row, index) =>
    Object.keys(links[index]!).length === 0 ? row : { ...row, links: links[index]! }
  );
};
