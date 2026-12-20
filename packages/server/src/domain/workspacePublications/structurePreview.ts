import {
  PUBLICATION_PREVIEW_TITLES,
  type PublicationStructurePreview
} from '@hyllahq/api-types/workspacePublicationsContract';
import type { ModelDocument } from '@hyllahq/api-types/modelTransferContract';
import type { DatabaseAdapter } from '../../db/database';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import { validateVariantMove, VariantError } from '../variants/variantTree';
import { titled } from './capturePublication';
import type { PublishedRecord, ReceivedRecordDb } from './db/workspacePublicationsDatabase';
import { structureChange } from './recordStructure';

type Structure = Pick<PublishedRecord, 'entity_type' | 'family' | 'parent'>;
type Change = PublicationStructurePreview['items'][number];

/** Read the immutable version in pages, retaining only the fields needed for comparison. */
const versionStructure = async (db: DatabaseAdapter, id: string, number: number) => {
  const structures = new Map<string, Structure>();
  let ordinal = -1;
  for (;;) {
    const page = await db.workspacePublications.listItems(id, number, ordinal, 100);
    for (const { source_id, data } of page) {
      structures.set(source_id, {
        entity_type: data.entity_type,
        family: data.family,
        parent: data.parent
      });
    }
    const last = page.at(-1);
    if (!last) return structures;
    ordinal = last.ordinal;
  }
};

const preview = (db: DatabaseAdapter, workspace: string) => {
  const items: Change[] = [];
  let total = 0;
  const add = (change: Omit<Change, 'title'>) => {
    total++;
    if (items.length < PUBLICATION_PREVIEW_TITLES) items.push({ ...change, title: null });
  };
  const finish = async (): Promise<PublicationStructurePreview> => {
    const ids = new Set(items.map(item => item.id));
    for (const item of items) {
      if (item.field === 'parent_id') {
        if (item.from !== null) ids.add(item.from);
        if (item.to !== null) ids.add(item.to);
      }
    }
    const titles = new Map((await titled(db, workspace, [...ids])).map(one => [one.id, one.title]));
    return {
      total,
      items: items.map(item => ({
        ...item,
        title: titles.get(item.id) ?? null,
        from:
          item.field === 'parent_id' && item.from !== null
            ? (titles.get(item.from) ?? item.from)
            : item.from,
        to:
          item.field === 'parent_id' && item.to !== null
            ? (titles.get(item.to) ?? item.to)
            : item.to
      }))
    };
  };
  return { add, finish };
};

export const publishingStructurePreview = async (
  db: DatabaseAdapter,
  workspace: string,
  publication: string,
  latest: number | null,
  records: ReadonlyMap<string, EntityDb>
) => {
  const result = preview(db, workspace);
  if (latest === null) return result.finish();
  const previous = await versionStructure(db, publication, latest);
  const familyCodes = new Map((await db.entities.listFamilies(workspace)).map(f => [f.id, f.code]));
  for (const [id, entity] of records) {
    const before = previous.get(id);
    if (!before) continue;
    const family = familyCodes.get(entity.family_id)!;
    if (family !== before.family)
      result.add({ id, field: 'family_id', from: before.family, to: family, action: 'change' });
    if (entity.parent_id !== before.parent)
      result.add({
        id,
        field: 'parent_id',
        from: before.parent,
        to: entity.parent_id,
        action: 'change'
      });
  }
  return result.finish();
};

export const receivingStructurePreview = async (
  db: DatabaseAdapter,
  workspace: string,
  publication: string,
  number: number,
  received: readonly ReceivedRecordDb[],
  planned: ModelDocument | null
) => {
  const result = preview(db, workspace);
  const incoming = await versionStructure(db, publication, number);
  const mappings = new Map(received.map(record => [record.source_id, record]));
  const entities = new Map(
    (await db.entities.getEntities(workspace, [...new Set(received.map(r => r.entity_id))])).map(
      entity => [entity.id, entity]
    )
  );
  const typeCodes = new Map(
    (await db.entities.listEntityTypes(workspace)).map(type => [type.id, type.code])
  );
  const families = await db.entities.listFamilies(workspace);
  const familyCodes = new Map(families.map(f => [f.id, f.code]));
  const familyIds = new Map(
    families.map(f => [`${typeCodes.get(f.entity_type_id)}/${f.code}`, f.id])
  );
  const plannedFamilies = new Set(planned?.families?.map(f => `${f.entity_type}/${f.code}`));
  for (const [source, data] of incoming) {
    const mapping = mappings.get(source);
    if (!mapping || mapping.detached) continue;
    const entity = entities.get(mapping.entity_id);
    if (!entity) continue;
    const known = mapping.received_family_id !== null;
    const key = `${data.entity_type}/${data.family}`;
    const familyId = familyIds.get(key);
    const familyAction = structureChange(
      entity.family_id,
      mapping.received_family_id,
      familyId,
      known
    );
    if (familyAction !== null) {
      const blocked =
        entity.variant_definition_id !== null ||
        (familyId === undefined && !plannedFamilies.has(key));
      result.add({
        id: entity.id,
        field: 'family_id',
        from: familyCodes.get(entity.family_id) ?? entity.family_id,
        to: data.family,
        action: familyAction === 'change' && blocked ? 'blocked' : familyAction
      });
    }
    const parentMapping = data.parent === null ? undefined : mappings.get(data.parent);
    const parentId = data.parent === null ? null : parentMapping?.entity_id;
    const action = structureChange(entity.parent_id, mapping.received_parent_id, parentId, known);
    if (action === null) continue;
    let blocked =
      entity.parent_id === null ||
      parentId === null ||
      (parentMapping === undefined
        ? !incoming.has(data.parent!)
        : !entities.has(parentMapping.entity_id));
    if (action === 'change' && !blocked && parentId !== undefined && parentId !== null) {
      try {
        await validateVariantMove(db, workspace, entity, parentId);
        blocked = (await db.entities.listEntities(workspace, { parent_id: parentId })).some(
          sibling => sibling.id !== entity.id && sibling.axis_key === entity.axis_key
        );
      } catch (error) {
        if (!(error instanceof VariantError)) throw error;
        blocked = true;
      }
    }
    result.add({
      id: entity.id,
      field: 'parent_id',
      from: entity.parent_id,
      to: parentId ?? data.parent,
      action: action === 'change' && blocked ? 'blocked' : action
    });
  }
  return result.finish();
};
