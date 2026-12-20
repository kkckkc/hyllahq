import { createHash } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';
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
  PublicationItemDb,
  PublishedRecord,
  VersionCapture,
  WorkspacePublicationDb
} from './db/workspacePublicationsDatabase';
import { pruneModel } from './pruneModel';
import { publishedRecords } from './publishedRecords';

/** The most notes a version keeps; one more says how many there were. */
const MAX_NOTES = 100;

const hashOf = (data: PublishedRecord) =>
  createHash('sha256').update(JSON.stringify(data)).digest('hex');

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The records of a publication as they are now, with the schema and the referenced records they
 * need. Run in a read snapshot, so that it is of one moment.
 */
export const capturePublication = async (
  reading: DatabaseAdapter,
  access: Access,
  publication: WorkspacePublicationDb,
  signal: AbortSignal
): Promise<{ capture: VersionCapture; items: PublicationItemDb[] }> => {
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
    locales: new Set<string>()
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
      if (candidate.catalog !== '' || candidate.channel !== '') continue;
      const key = `${candidate.attribute_id}|${candidate.locale}`;
      byAddress.set(key, [...(byAddress.get(key) ?? []), candidate]);
    }
    const allowed = attributesOf(entity);
    for (const here of byAddress.values()) {
      const { attribute_id: id, locale } = here[0]!;
      const attribute = attributes.get(id);
      if (!attribute || !allowed.has(id) || attribute.type === 'asset_reference') continue;
      if (attribute.archived && !axes.has(id)) continue;
      const sources = policies.get(id)?.sources;
      const resolved = resolveValue({
        chain: [entity.id],
        candidates: here,
        locale,
        catalog: '',
        channel: '',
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
      if (axes.has(id)) axisValues[attribute.code] = value;
      else {
        values.push({ attribute: attribute.code, locale, value });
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
    const data: PublishedRecord = {
      entity_type: type,
      family,
      variant_definition: depth === 0 ? (definition?.code ?? null) : null,
      parent: entity.parent_id,
      axis_values: Object.fromEntries(
        Object.entries(axisValues).toSorted(([a], [b]) => compare(a, b))
      ),
      values: values.toSorted(
        (a, b) => compare(a.attribute, b.attribute) || compare(a.locale, b.locale)
      ),
      identifiers: (await db.externalIdentifiers.listForEntity(workspace, entity.id))
        .map(({ system, id }) => ({ system, id }))
        .toSorted((a, b) => compare(a.system, b.system) || compare(a.id, b.id))
    };
    return { depth, data };
  };

  // A map also visits what is added to it while it is iterated, so references are followed
  const described: (Omit<PublicationItemDb, 'ordinal'> & { depth: number })[] = [];
  for (const entity of included.values()) {
    if (described.length % 50 === 0) await setImmediate();
    signal.throwIfAborted();
    const { depth, data } = await describe(
      entity,
      await db.values.listCandidates(workspace, [entity.id])
    );
    described.push({
      source_id: entity.id,
      role: selected.has(entity.id) ? 'selected' : 'dependency',
      hash: hashOf(data),
      data,
      depth
    });
  }

  if (noted > notes.length) notes.push(`${noted - notes.length} more references were left out`);
  return {
    capture: {
      captured_at: new Date(),
      model: pruneModel(await exportModel(db, workspace, { roles: false }), needs),
      notes,
      selected_records: selected.size,
      referenced_records: included.size - selected.size
    },
    // Parents before their variants
    items: described
      .toSorted((a, b) => a.depth - b.depth || compare(a.source_id, b.source_id))
      .map(({ depth: _depth, ...item }, ordinal) => ({ ...item, ordinal }))
  };
};

/** Titles of records for people to recognise them by, in the order of the ids. */
export const titled = async (db: DatabaseAdapter, workspace: string, ids: readonly string[]) => {
  const titles = await readTitles(db, workspace, [...ids]);
  return ids.map(id => ({ id, title: titles.get(id) ?? null }));
};
