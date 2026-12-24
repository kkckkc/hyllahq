import { createHash } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';
import type { BulkSelection } from '@hyllahq/api-types/bulkActionsContract';
import type { Access } from '@hyllahq/api-types/permissions';
import { MODEL_READS, withCachedReads } from '../../db/cachedReads';
import type { DatabaseAdapter } from '../../db/database';
import { policiesByAttribute } from '../attributes/attributePolicy';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import { effectiveAttributeIds } from '../entities/familyRules';
import { exportModel } from '../modelTransfer/exportModel';
import type { ValueCandidateDb } from '../values/db/valuesDatabase';
import { resolveValue } from '../values/resolveValue';
import { readTitles } from '../variants/variantTree';
import type {
  PublicationAssetDb,
  PublicationItemDb,
  PublishedAsset,
  PublishedCategory,
  PublishedOffer,
  PublishedRecord,
  VersionCapture,
  WorkspacePublicationDb
} from './db/workspacePublicationsDatabase';
import { keptRecords } from './keptRecords';
import { pruneModel } from './pruneModel';
import { publishedRecords } from './publishedRecords';

/** The most notes a version keeps; one more says how many there were. */
const MAX_NOTES = 100;

const hashOf = (data: PublishedRecord) =>
  createHash('sha256').update(JSON.stringify(data)).digest('hex');

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export const publishedAsset = async (
  db: DatabaseAdapter,
  workspace: string,
  id: string
): Promise<PublishedAsset | null> => {
  const asset = await db.assets.getAsset(workspace, id);
  if (asset === null) return null;
  const files = await db.assets.listLocaleFiles(workspace, [id]);
  const alts = asset.kind === 'image' ? await db.assets.listDefaultAlt(workspace, [id]) : [];
  return {
    name: asset.name,
    kind: asset.kind,
    content_type: asset.content_type,
    size: asset.size,
    sha256: asset.sha256,
    file_key: asset.file_key,
    width: asset.width,
    height: asset.height,
    duration_ms: asset.duration_ms,
    has_thumbnail: asset.has_thumbnail,
    phash: asset.phash,
    source: asset.source,
    tags: asset.tags,
    licence: asset.licence,
    licence_holder: asset.licence_holder,
    licence_note: asset.licence_note,
    expires_at: asset.expires_at,
    // Left out otherwise, so that the hash of other assets is what it was
    ...(asset.dam === null
      ? {}
      : {
          dam: {
            connector: asset.dam.connector,
            external_id: asset.dam.external_id,
            revision: asset.dam.revision,
            missing: asset.dam.missing
          }
        }),
    ...(alts.length === 0
      ? {}
      : { alt: Object.fromEntries(alts.map(alt => [alt.locale, alt.text])) }),
    locale_files: files.map(file => ({
      purpose: file.purpose,
      locale: file.locale,
      name: file.name,
      file_key: file.file_key,
      content_type: file.content_type,
      size: file.size,
      sha256: file.sha256
    }))
  };
};

/**
 * The records of a publication as they are now, with the schema and the referenced records they
 * need. Run in a read snapshot, so that it is of one moment. `previous` has the records published
 * before, of which those that only stopped matching are kept as they are unless that withdraws them.
 */
export const capturePublication = async (
  reading: DatabaseAdapter,
  access: Access,
  publication: Pick<
    WorkspacePublicationDb,
    'workspace_id' | 'excluded_ids' | 'withdraw_unmatched'
  > & { selections: BulkSelection[] },
  previous: readonly string[],
  signal?: AbortSignal
): Promise<{
  capture: VersionCapture;
  items: PublicationItemDb[];
  assets: PublicationAssetDb[];
}> => {
  const db = withCachedReads(reading, MODEL_READS);
  const workspace = publication.workspace_id;
  const excluded = new Set(publication.excluded_ids);
  const { records: selected, reader } = await publishedRecords(
    db,
    access,
    workspace,
    publication.selections,
    excluded,
    signal
  );

  const types = new Map((await db.entities.listEntityTypes(workspace)).map(t => [t.id, t.code]));
  const families = new Map((await db.entities.listFamilies(workspace)).map(f => [f.id, f.code]));
  const definitions = new Map(
    (await db.variants.listDefinitions(workspace)).map(definition => [definition.id, definition])
  );
  const attributes = new Map(
    (await db.attributes.listAttributes(workspace, true)).map(attribute => [
      attribute.id,
      attribute
    ])
  );
  const policies = await policiesByAttribute(db, workspace);
  const typeLinks = await db.entities.listEntityTypeGroups(workspace);
  const familyLinks = await db.entities.listFamilyGroups(workspace);
  const memberships = await db.attributes.listMemberships(workspace);
  const familyAttributes = new Map<string, Set<string>>();
  const attributesOf = (entity: EntityDb) => {
    let ids = familyAttributes.get(entity.family_id);
    if (ids === undefined) {
      const groupsOf = (links: typeof typeLinks, id: string) =>
        links.filter(link => link.owner_id === id).map(link => link.group_id);
      ids = new Set(
        effectiveAttributeIds(
          groupsOf(typeLinks, entity.entity_type_id),
          groupsOf(familyLinks, entity.family_id),
          memberships
        )
      );
      familyAttributes.set(entity.family_id, ids);
    }
    return ids;
  };

  const notes: string[] = [];
  let noted = 0;
  const note = (message: string) => {
    noted++;
    if (notes.length < MAX_NOTES) notes.push(message);
  };
  const needs = {
    families: new Set<string>(),
    definitions: new Set<string>(),
    locales: new Set<string>(),
    roles: new Set<string>(),
    relationTypes: new Set<string>()
  };
  const offered = {
    channels: new Set<string>(),
    catalogs: new Set<string>(),
    /** The categories records are placed in, by tree code. */
    categories: new Map<string, Set<string>>()
  };

  const assets = new Map<string, PublishedAsset>();
  /** Adds an asset that is used, unless it does not exist. */
  const addAsset = async (id: string) => {
    if (assets.has(id)) return true;
    const asset = await publishedAsset(db, workspace, id);
    if (asset === null) return false;
    assets.set(id, asset);
    for (const file of asset.locale_files) needs.locales.add(file.locale);
    for (const locale of Object.keys(asset.alt ?? {})) needs.locales.add(locale);
    return true;
  };

  /** The links of a record, and the links of the records above that it hides. */
  const describeLinks = async (entity: EntityDb) => {
    const own = await db.assetLinks.listLinks(workspace, [entity.id]);
    const alts = await db.assetLinks.listAlt(
      workspace,
      own.map(link => link.id)
    );
    const links: NonNullable<PublishedRecord['links']> = [];
    for (const link of own) {
      if (!(await addAsset(link.asset_id))) continue;
      needs.roles.add(link.role_code);
      const alt: Record<string, string> = {};
      for (const one of alts.filter(alt => alt.link_id === link.id)) {
        alt[one.locale] = one.text;
        needs.locales.add(one.locale);
      }
      links.push({ asset: link.asset_id, role: link.role_code, alt });
    }
    const hidden: NonNullable<PublishedRecord['hidden']> = [];
    for (const { link_id } of await db.assetLinks.listHidden(workspace, [entity.id])) {
      const link = await db.assetLinks.getLink(workspace, link_id);
      if (link === null) continue;
      hidden.push({ record: link.entity_id, asset: link.asset_id, role: link.role_code });
    }
    return {
      ...(links.length > 0 ? { links } : {}),
      ...(hidden.length > 0
        ? {
            hidden: hidden.toSorted((a, b) => compare(a.asset, b.asset) || compare(a.role, b.role))
          }
        : {})
    };
  };

  const included = new Map<string, EntityDb>(selected);
  /** Adds a record others refer to, with its ancestors, unless it is held back or archived. */
  const refer = async (id: string) => {
    if (included.has(id)) return true;
    const chain = await reader.chain(id);
    if (chain?.every(one => one.status !== 'archived' && !excluded.has(one.id)) !== true) {
      return false;
    }
    for (const one of chain) included.set(one.id, one);
    return true;
  };

  const describe = async (entity: EntityDb, candidates: readonly ValueCandidateDb[]) => {
    const depth = (await reader.chain(entity.id))!.length - 1;
    const definition =
      entity.variant_definition_id === null
        ? undefined
        : definitions.get(entity.variant_definition_id);
    const axes = new Set(depth === 0 ? [] : (definition?.levels[depth - 1]?.axes ?? []));
    const axisValues: PublishedRecord['axis_values'] = {};
    const values: PublishedRecord['values'] = [];

    const byAddress = new Map<string, ValueCandidateDb[]>();
    for (const candidate of candidates) {
      const key = JSON.stringify([
        candidate.attribute_id,
        candidate.locale,
        candidate.catalog,
        candidate.channel
      ]);
      byAddress.set(key, [...(byAddress.get(key) ?? []), candidate]);
    }
    const allowed = attributesOf(entity);
    for (const here of byAddress.values()) {
      const { attribute_id: id, locale, catalog, channel } = here[0]!;
      const attribute = attributes.get(id);
      if (!attribute || !allowed.has(id)) continue;
      if (attribute.archived && !axes.has(id)) continue;
      // What tells variants apart is the same everywhere
      if (axes.has(id) && (catalog !== '' || channel !== '')) continue;
      const sources = policies.get(id)?.sources;
      const resolved = resolveValue({
        chain: [entity.id],
        candidates: here,
        locale,
        catalog,
        channel,
        fallbacks: [],
        ...(sources ? { sources } : {})
      });
      if (resolved === null) continue;
      let value = resolved.value;
      if (attribute.type === 'entity_reference') {
        const ids = Array.isArray(value) ? (value as string[]) : [value as string];
        const kept: string[] = [];
        for (const target of ids) {
          if (await refer(target)) kept.push(target);
          else note(`${entity.id}: '${attribute.code}' refers to ${target}, which is held back`);
        }
        if (kept.length === 0) continue;
        value = Array.isArray(value) ? kept : kept[0];
      }
      if (attribute.type === 'asset_reference' && !(await addAsset(value as string))) {
        note(`${entity.id}: '${attribute.code}' refers to the asset ${value}, which is gone`);
        continue;
      }
      if (axes.has(id)) axisValues[attribute.code] = value;
      else {
        values.push({
          attribute: attribute.code,
          locale,
          ...(catalog === '' ? {} : { catalog }),
          ...(channel === '' ? {} : { channel }),
          value
        });
        if (catalog !== '') offered.catalogs.add(catalog);
        if (channel !== '') offered.channels.add(channel);
        if (locale !== '') needs.locales.add(locale);
      }
    }

    const type = types.get(entity.entity_type_id)!;
    const family = families.get(entity.family_id)!;
    needs.families.add(`${type}/${family}`);
    if (definition) {
      const owner = `${type}/${families.get(definition.family_id)}`;
      needs.families.add(owner);
      needs.definitions.add(`${owner}/${definition.code}`);
    }
    const placements: NonNullable<PublishedRecord['placements']> = [];
    for (const category of await db.categories.listForEntity(workspace, entity.id)) {
      placements.push({ tree: category.tree_code, category: category.code });
      const inTree = offered.categories.get(category.tree_code) ?? new Set<string>();
      offered.categories.set(category.tree_code, inTree.add(category.id));
    }
    const data: PublishedRecord = {
      entity_type: type,
      family,
      variant_definition: depth === 0 ? (definition?.code ?? null) : null,
      parent: entity.parent_id,
      axis_values: Object.fromEntries(
        Object.entries(axisValues).toSorted(([a], [b]) => compare(a, b))
      ),
      values: values.toSorted(
        (a, b) =>
          compare(a.attribute, b.attribute) ||
          compare(a.locale, b.locale) ||
          compare(a.catalog ?? '', b.catalog ?? '') ||
          compare(a.channel ?? '', b.channel ?? '')
      ),
      identifiers: (await db.externalIdentifiers.listForEntity(workspace, entity.id))
        .map(({ system, id }) => ({ system, id }))
        .toSorted((a, b) => compare(a.system, b.system) || compare(a.id, b.id)),
      ...(await describeLinks(entity)),
      ...(placements.length > 0
        ? {
            placements: placements.toSorted(
              (a, b) => compare(a.tree, b.tree) || compare(a.category, b.category)
            )
          }
        : {})
    };
    return { depth, data };
  };

  /** The relations from a record to others that are published. */
  const describeRelations = async (id: string) =>
    (await db.relations.listForEntity(workspace, id))
      .filter(
        relation => relation.source_entity_id === id && included.has(relation.target_entity_id)
      )
      .toSorted((a, b) => compare(a.id, b.id))
      .map(relation => {
        needs.relationTypes.add(relation.type_code);
        return {
          id: relation.id,
          type: relation.type_code,
          target: relation.target_entity_id,
          data: relation.data,
          sort_order: relation.sort_order
        };
      });

  /** The names of what there is content for, with the categories used and those above them. */
  const describeOffer = async (): Promise<PublishedOffer> => {
    const trees: PublishedOffer['category_trees'] = [];
    for (const tree of await db.categories.listTrees(workspace)) {
      const used = offered.categories.get(tree.code);
      if (used === undefined) continue;
      const rows = await db.categories.listCategories(workspace, tree.code);
      const byId = new Map(rows.map(row => [row.id, row]));
      const wanted = new Map<string, { depth: number; category: PublishedCategory }>();
      for (const id of used) {
        const path = [];
        for (let row = byId.get(id); row; row = byId.get(row.parent_id ?? '')) path.unshift(row);
        for (const [depth, row] of path.entries()) {
          const parent = row.parent_id === null ? null : (byId.get(row.parent_id)?.code ?? null);
          const { code, label, sort_order } = row;
          wanted.set(row.id, { depth, category: { code, parent, label, sort_order } });
        }
      }
      trees.push({
        code: tree.code,
        label: tree.label,
        categories: [...wanted.values()]
          .toSorted((a, b) => a.depth - b.depth || compare(a.category.code, b.category.code))
          .map(one => one.category)
      });
    }
    const named = (rows: readonly { code: string; label: string }[], used: ReadonlySet<string>) =>
      rows.filter(row => used.has(row.code)).map(({ code, label }) => ({ code, label }));
    return {
      category_trees: trees,
      channels: named(await db.locales.listChannels(workspace), offered.channels),
      catalogs: named(await db.catalogs.listCatalogs(workspace), offered.catalogs)
    };
  };

  // A map also visits what is added to it while it is iterated, so references are followed
  const described: (Omit<PublicationItemDb, 'ordinal' | 'hash'> & { depth: number })[] = [];
  for (const entity of included.values()) {
    if (described.length % 50 === 0) await setImmediate();
    signal?.throwIfAborted();
    const { depth, data } = await describe(
      entity,
      await db.values.listCandidates(workspace, [entity.id])
    );
    described.push({
      source_id: entity.id,
      role: selected.has(entity.id) ? 'selected' : 'dependency',
      data,
      depth
    });
  }

  // Relations are added once it is known which records are published
  const complete: Omit<PublicationItemDb, 'ordinal'>[] = [];
  // Parents before their variants
  for (const { depth: _depth, data, ...item } of described.toSorted(
    (a, b) => a.depth - b.depth || compare(a.source_id, b.source_id)
  )) {
    signal?.throwIfAborted();
    const relations = await describeRelations(item.source_id);
    const whole = relations.length > 0 ? { ...data, relations } : data;
    complete.push({ ...item, hash: hashOf(whole), data: whole });
  }

  if (noted > notes.length) notes.push(`${noted - notes.length} more references were left out`);
  const content = {
    model: pruneModel(await exportModel(db, workspace, { roles: false }), needs),
    offer: await describeOffer(),
    kept_ids: await keptRecords(reader, publication, publication.selections, previous, included)
  };
  const publishedAssets = [...assets]
    .toSorted(([a], [b]) => compare(a, b))
    .map(([source_id, data], ordinal) => ({ source_id, ordinal, data }));
  const items = complete.map((item, ordinal) => ({ ...item, ordinal }));
  const hash = createHash('sha256')
    .update(JSON.stringify([content.model, content.offer, content.kept_ids.toSorted()]))
    .update(JSON.stringify(publishedAssets));
  for (const { source_id, role, hash: of } of items) hash.update(`${source_id}:${role}:${of};`);
  return {
    capture: {
      captured_at: new Date(),
      ...content,
      notes,
      selected_records: selected.size,
      referenced_records: included.size - selected.size,
      asset_count: assets.size,
      content_hash: hash.digest('hex')
    },
    assets: publishedAssets,
    items
  };
};

/** Titles of records for people to recognise them by, in the order of the ids. */
export const titled = async (db: DatabaseAdapter, workspace: string, ids: readonly string[]) => {
  const titles = await readTitles(db, workspace, [...ids]);
  return ids.map(id => ({ id, title: titles.get(id) ?? null }));
};
