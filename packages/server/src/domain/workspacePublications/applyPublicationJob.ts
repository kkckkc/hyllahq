import { isDeepStrictEqual } from 'node:util';
import { AttributeValueError } from '@hyllahq/api-types/attributeTypes/definition';
import type { ModelDocument } from '@hyllahq/api-types/modelTransferContract';
import { upstreamSource } from '@hyllahq/api-types/workspacePublicationsContract';
import { ORPCError } from '@orpc/server';
import type { z } from 'zod';
import { MODEL_READS, RECORD_READS, withCachedReads } from '../../db/cachedReads';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import type { FileStorage } from '../../storage/fileStorage';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import { removeReplacedLocaleFiles } from '../assets/assetLocaleFiles';
import { removeReplacedFile } from '../assets/assetService';
import { createRecord } from '../entities/createEntity';
import { requireFamilyChange, saveEntityUpdate } from '../entities/changeFamily';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import { recordEntityEvent } from '../entities/entityAudit';
import { identifierChange } from '../externalIdentifiers/identifierHistory';
import {
  IdentifierTypeError,
  requireIdentifierType
} from '../externalIdentifiers/identifierService';
import { type ChangeSetHandle, openChangeSet, recordHistory } from '../history/historyService';
import type { JobRecordErrorInput } from '../jobs/db/jobsDatabase';
import type { JobDefinition } from '../jobs/jobDefinition';
import { PermanentJobError } from '../jobs/jobRetry';
import { onArchived } from '../listings/onArchived';
import { moveVariant, orVariantError } from '../variants/variantTree';
import { importModel } from '../modelTransfer/applyModel';
import {
  OwnershipError,
  rebuildProjection,
  removeValue,
  setValue,
  ValueError,
  type WriteContext
} from '../values/valueService';
import type {
  PublicationItemDb,
  PublicationMappingsDb,
  ReceivedRecordDb,
  WorkspacePublicationDb
} from './db/workspacePublicationsDatabase';
import { asCaller, jobCaller, mayReceive } from './publicationAccess';
import { planSchema, previousModel } from './publicationSchema';
import {
  createCategories,
  loadPlacementTargets,
  type PlacementTargets,
  planCategories,
  receivePlacements
} from './receivePlacements';
import { receiveRelations } from './receiveRelations';
import {
  type AssetResult,
  discardStaged,
  receiveAsset,
  stageAsset,
  type StagedAsset
} from './receiveAssets';
import { localAsset, receiveLinks } from './receiveLinks';
import { publicationApplyJobType } from './queueApply';
import { structureChange } from './recordStructure';

export const APPLY_CHUNK_RECORDS = 50;
/** Fewer, as their files are copied between the chunks. */
export const APPLY_CHUNK_ASSETS = 10;

type Phase = 'schema' | 'assets' | 'categories' | 'records' | 'values' | 'withdrawals' | 'done';
type Checkpoint = { phase: Phase; ordinal: number };

/** Ends a run whose version has been overtaken by a newer one, which brings everything itself. */
class Superseded extends Error {}

const messageOf = (error: unknown) => {
  if (
    error instanceof ORPCError ||
    error instanceof ValueError ||
    error instanceof AttributeValueError ||
    error instanceof DatabaseError
  ) {
    return error.message;
  }
  throw error;
};

/** Infrastructure failures retry the chunk; only invalid structural changes are record errors. */
const structureFailureMessage = (error: unknown) => {
  if (
    error instanceof DatabaseError &&
    !['unique', 'foreign', 'check', 'notnull'].includes(error.code)
  ) {
    throw error;
  }
  return messageOf(error);
};

/** The schema of the receiving workspace by code, as records are published. */
const loadSchema = async (db: DatabaseAdapter, workspace: string, model: ModelDocument) => {
  const types = await db.entities.listEntityTypes(workspace);
  const typeCodes = new Map(types.map(type => [type.id, type.code]));
  const families = await db.entities.listFamilies(workspace);
  const familyKeys = new Map(
    families.map(family => [family.id, `${typeCodes.get(family.entity_type_id)}/${family.code}`])
  );
  return {
    types: new Map(types.map(type => [type.code, type.id])),
    families: new Map(families.map(family => [familyKeys.get(family.id)!, family.id])),
    definitions: new Map(
      (await db.variants.listDefinitions(workspace)).map(definition => [
        `${familyKeys.get(definition.family_id)}/${definition.code}`,
        definition.id
      ])
    ),
    attributes: new Map(
      (await db.attributes.listAttributes(workspace, true)).map(one => [one.code, one])
    ),
    locales: new Set((await db.locales.listLocales(workspace)).map(locale => locale.code)),
    published: new Map((model.attributes ?? []).map(one => [one.code, one.type]))
  };
};
type Schema = Awaited<ReturnType<typeof loadSchema>>;

type RunContext = {
  workspace: string;
  publication: WorkspacePublicationDb;
  source: string;
  upstreamName: string;
  userId: string;
  tokenId: string | null;
  runId: string;
  schema: Schema;
  /** The upstream ids of the records of the version. */
  publishedRecords: ReadonlySet<string>;
  /** The channel and catalog here for each upstream one that is received. */
  channels: ReadonlyMap<string, string>;
  catalogs: ReadonlyMap<string, string>;
  placements: PlacementTargets;
};

/** The mappings whose target still exists, from upstream code to the code here. */
const loadScopes = async (
  db: DatabaseAdapter,
  workspace: string,
  mappings: PublicationMappingsDb
) => {
  const among = async (
    list: PublicationMappingsDb['channels'],
    rows: Promise<readonly { code: string }[]>
  ) => {
    const here = new Set((await rows).map(row => row.code));
    return new Map(
      list.filter(pair => here.has(pair.target)).map(pair => [pair.source, pair.target])
    );
  };
  return {
    channels: await among(mappings.channels, db.locales.listChannels(workspace)),
    catalogs: await among(mappings.catalogs, db.catalogs.listCatalogs(workspace))
  };
};

/** Where a value goes here; null when its channel or catalog is not received. */
const localScope = (run: RunContext, { catalog = '', channel = '' }) => {
  const local = {
    catalog: catalog === '' ? '' : run.catalogs.get(catalog),
    channel: channel === '' ? '' : run.channels.get(channel)
  };
  return local.catalog === undefined || local.channel === undefined
    ? null
    : { catalog: local.catalog, channel: local.channel };
};

/** The change set of one record, opened by the first change so that a record is one version. */
const recordVersion = (run: RunContext) => {
  let changeSet: ChangeSetHandle | undefined;
  const open = async (on: DatabaseAdapter) => {
    changeSet ??= await openChangeSet(on, {
      workspaceId: run.workspace,
      actor: run.userId,
      token: run.tokenId,
      job: run.runId,
      source: run.source,
      message: `Received from ${run.upstreamName}`
    });
    return changeSet;
  };
  /** Rolls back alone, with the change set it opened, if it fails. */
  const inSavepoint = async <T>(
    on: DatabaseAdapter,
    work: (savepoint: DatabaseAdapter) => Promise<T>
  ) => {
    const before = changeSet;
    try {
      return await on.core.savepoint(work);
    } catch (error) {
      changeSet = before;
      throw error;
    }
  };
  return { open, inSavepoint, changed: () => changeSet !== undefined };
};

const errorOf = (
  sourceId: string,
  entityId: string | null,
  field: string | null,
  code: string,
  message: string
): JobRecordErrorInput => ({
  record_ref: `upstream record ${sourceId}`,
  record_key: sourceId,
  entity_id: entityId,
  field,
  code,
  message
});

/**
 * The local records a value refers to. One that was deleted here is left out, as that was decided
 * here; one that could not be received is reported.
 */
const localReferences = async (tx: DatabaseAdapter, run: RunContext, value: unknown) => {
  const ids = Array.isArray(value) ? (value as string[]) : [value as string];
  const local: string[] = [];
  const missing: string[] = [];
  for (const id of ids) {
    const received = await tx.workspacePublications.getReceived(
      run.workspace,
      run.publication.workspace_id,
      id
    );
    if (received === null) missing.push(id);
    else if ((await tx.entities.getEntity(run.workspace, received.entity_id)) !== null) {
      local.push(received.entity_id);
    }
  }
  const found = [...new Set(local)];
  return {
    value: found.length === 0 ? undefined : Array.isArray(value) ? found : found[0],
    missing
  };
};

/** The assets here for the ids a value holds, as `localReferences` is for records. */
const localAssetReferences = async (tx: DatabaseAdapter, run: RunContext, value: unknown) => {
  const ids = Array.isArray(value) ? (value as string[]) : [value as string];
  const local: string[] = [];
  const missing: string[] = [];
  for (const id of ids) {
    const asset = await localAsset(tx, linkRun(run), id);
    if (asset === undefined) missing.push(id);
    else if (asset !== null) local.push(asset);
  }
  const found = [...new Set(local)];
  return {
    value: found.length === 0 ? undefined : Array.isArray(value) ? found : found[0],
    missing
  };
};

const linkRun = (run: RunContext) => ({
  workspace: run.workspace,
  sourceWorkspace: run.publication.workspace_id,
  locales: run.schema.locales
});

/** Brings back a record a withdrawal archived, unless someone here has changed that since. */
const restore = async (
  tx: DatabaseAdapter,
  run: RunContext,
  received: ReceivedRecordDb,
  entity: EntityDb
) => {
  if (entity.status !== 'archived' || received.status_before === null) return;
  const [archive] = await tx.listings.getArchives(run.workspace, [entity.id]);
  if (archive?.archived_at.getTime() !== received.withdrawn_at?.getTime()) return;
  const updated: EntityDb = {
    ...entity,
    status: received.status_before,
    updated_at: new Date()
  };
  await tx.entities.updateEntity(updated);
  await recordEntityEvent(
    tx,
    {
      workspaceId: run.workspace,
      actor: run.userId,
      changeSet: await recordVersion(run).open(tx)
    },
    'update',
    entity,
    updated
  );
  await rebuildProjection(tx, run.workspace, entity.id);
};

/** Makes the record here if it is new; its values follow once every record exists. */
const receiveRecord = async (
  tx: DatabaseAdapter,
  run: RunContext,
  item: PublicationItemDb
): Promise<JobRecordErrorInput[]> => {
  const { workspace, publication, schema } = run;
  const upstream = publication.workspace_id;
  const received = await tx.workspacePublications.getReceived(workspace, upstream, item.source_id);
  if (received !== null) {
    if (received.role === item.role && received.withdrawn_at === null) return [];
    const entity = await tx.entities.getEntityForUpdate(workspace, received.entity_id);
    if (entity !== null && received.withdrawn_at !== null && !received.detached) {
      await restore(tx, run, received, entity);
    }
    await tx.workspacePublications.putReceived({
      ...received,
      role: item.role,
      withdrawn_at: null,
      status_before: null
    });
    return [];
  }

  const { data } = item;
  const failed = (code: string, message: string) => [
    errorOf(item.source_id, null, null, code, message)
  ];
  const typeId = schema.types.get(data.entity_type);
  const familyKey = `${data.entity_type}/${data.family}`;
  const familyId = schema.families.get(familyKey);
  if (typeId === undefined || familyId === undefined) {
    return failed('missing_schema', `The family '${familyKey}' does not exist here`);
  }
  const definitionId =
    data.variant_definition === null
      ? undefined
      : schema.definitions.get(`${familyKey}/${data.variant_definition}`);
  if (data.variant_definition !== null && definitionId === undefined) {
    return failed(
      'missing_schema',
      `The variant definition '${data.variant_definition}' does not exist here`
    );
  }

  let parentId: string | null = null;
  if (data.parent !== null) {
    const parent = await tx.workspacePublications.getReceived(workspace, upstream, data.parent);
    if (parent === null) {
      return failed('missing_parent', 'The record above it could not be received');
    }
    // The tree was deleted here, so its variants are not wanted either
    if ((await tx.entities.getEntity(workspace, parent.entity_id)) === null) return [];
    parentId = parent.entity_id;
  }

  const axisValues: Record<string, unknown> = {};
  for (const [code, value] of Object.entries(data.axis_values)) {
    const attribute = schema.attributes.get(code);
    if (attribute === undefined || attribute.type !== schema.published.get(code)) {
      return failed('missing_schema', `The axis '${code}' does not exist here with its type`);
    }
    const local =
      attribute.type === 'entity_reference' ? (await localReferences(tx, run, value)).value : value;
    if (local === undefined) {
      return failed('missing_reference', `What the axis '${code}' refers to is not here`);
    }
    axisValues[attribute.id] = local;
  }

  try {
    await tx.core.savepoint(async savepoint => {
      const created = await createRecord(
        savepoint,
        {
          workspaceId: workspace,
          actor: run.userId,
          token: run.tokenId,
          job: run.runId,
          source: run.source,
          message: `Received from ${run.upstreamName}`
        },
        {
          entity_type_id: typeId,
          family_id: familyId,
          parent_id: parentId,
          variant_definition_id: parentId === null ? definitionId : undefined,
          axis_values: axisValues,
          status: 'draft',
          catalog_codes: [],
          values: []
        }
      );
      await savepoint.workspacePublications.putReceived({
        workspace_id: workspace,
        source_workspace_id: upstream,
        source_id: item.source_id,
        entity_id: created.id,
        role: item.role,
        hash: null,
        withdrawn_at: null,
        status_before: null,
        detached: false,
        received_family_id: created.family_id,
        received_parent_id: created.parent_id,
        links: null,
        relations: null,
        placements: null
      });
      await rebuildProjection(savepoint, workspace, created.id);
    });
    return [];
  } catch (error) {
    return failed('create_failed', `The record could not be created: ${messageOf(error)}`);
  }
};

/** Synchronizes the fields whose local value still matches what this publication set. */
const receiveStructure = async (
  tx: DatabaseAdapter,
  run: RunContext,
  entity: EntityDb,
  item: PublicationItemDb,
  received: ReceivedRecordDb,
  version: ReturnType<typeof recordVersion>,
  fail: (field: string, code: string, message: string) => void
) => {
  const { workspace, publication, schema } = run;
  const entityId = entity.id;
  // Check structure even for a version whose content was already received. The baseline advances
  // only with a successful change, so a failed move can be retried and a local choice is preserved.
  const structure = {
    received_family_id: received.received_family_id,
    received_parent_id: received.received_parent_id
  };
  if (received.received_family_id === null) return structure;
  const familyId = schema.families.get(`${item.data.entity_type}/${item.data.family}`);
  if (structureChange(entity.family_id, received.received_family_id, familyId, true) === 'change') {
    try {
      structure.received_family_id = await version.inSavepoint(tx, async savepoint => {
        if (familyId === undefined) {
          throw new ORPCError('BAD_REQUEST', {
            message: `The family '${item.data.family}' does not exist here`
          });
        }
        await requireFamilyChange(savepoint, entity, familyId);
        await saveEntityUpdate(
          savepoint,
          { workspaceId: workspace, actor: run.userId, changeSet: await version.open(savepoint) },
          entity,
          { ...entity, family_id: familyId, updated_at: new Date() }
        );
        return familyId;
      });
    } catch (error) {
      fail('family_id', 'family_change_failed', structureFailureMessage(error));
    }
  }
  const parentMapping =
    item.data.parent === null
      ? null
      : await tx.workspacePublications.getReceived(
          workspace,
          publication.workspace_id,
          item.data.parent
        );
  const parentId = item.data.parent === null ? null : parentMapping?.entity_id;
  if (structureChange(entity.parent_id, received.received_parent_id, parentId, true) === 'change') {
    try {
      structure.received_parent_id = await version.inSavepoint(tx, async savepoint => {
        if (parentId === undefined || parentId === null) {
          throw new ORPCError('BAD_REQUEST', { message: 'The new parent could not be received' });
        }
        const before = (await savepoint.entities.getEntity(workspace, entityId))!;
        const changeSet = await version.open(savepoint);
        const moved = await orVariantError(moveVariant(savepoint, workspace, entityId, parentId));
        await recordEntityEvent(
          savepoint,
          { workspaceId: workspace, actor: run.userId, changeSet },
          'move',
          before,
          moved
        );
        return parentId;
      });
    } catch (error) {
      fail('parent_id', 'parent_change_failed', structureFailureMessage(error));
    }
  }
  return structure;
};

type ItemResult = { errors: JobRecordErrorInput[]; changed: boolean; unchanged: boolean };

/** Sets what the record has upstream as the source of the upstream workspace, and nothing else. */
const receiveValues = async (
  tx: DatabaseAdapter,
  run: RunContext,
  item: PublicationItemDb
): Promise<ItemResult> => {
  const { workspace, publication, schema, source } = run;
  const skipped = { errors: [], changed: false, unchanged: true };
  const received = await tx.workspacePublications.getReceived(
    workspace,
    publication.workspace_id,
    item.source_id
  );
  // Reported when it could not be made; deleted or merged here, it is no longer updated
  if (received === null) return { errors: [], changed: false, unchanged: false };
  if (received.detached) return skipped;
  const entityId = received.entity_id;
  const entity = await tx.entities.getEntityForUpdate(workspace, entityId);
  if (entity === null) return skipped;

  const version = recordVersion(run);
  const errors: JobRecordErrorInput[] = [];
  const fail = (field: string | null, code: string, message: string) =>
    errors.push(errorOf(item.source_id, entityId, field, code, message));
  const structure = await receiveStructure(tx, run, entity, item, received, version, fail);
  if (received.hash === item.hash && !version.changed() && errors.length === 0) return skipped;

  const staleRecords = new Set<string>();
  const context: WriteContext = {
    workspaceId: workspace,
    actor: run.userId,
    token: run.tokenId,
    job: run.runId,
    rawRef: `${publication.workspace_id}/${item.source_id}`,
    lazyChangeSet: version.open,
    staleRecords
  };
  const record = withCachedReads(tx, RECORD_READS);
  const address = (
    attribute: AttributeDb,
    locale: string,
    scope: { catalog: string; channel: string }
  ) => ({
    entityId,
    attributeId: attribute.id,
    locale,
    ...scope,
    source
  });

  const wanted = new Set<string>();
  for (const { attribute: code, locale, value, ...upstreamScope } of item.data.values) {
    const scope = localScope(run, upstreamScope);
    if (scope === null) continue;
    const attribute = schema.attributes.get(code);
    // Removed here, so it is not wanted here
    if (attribute === undefined || attribute.archived) continue;
    if (locale !== '' && !schema.locales.has(locale)) continue;
    const field = [code, locale, scope.catalog, scope.channel].map(part => part || '*').join(':');
    wanted.add(JSON.stringify([attribute.id, locale, scope.catalog, scope.channel]));
    if (attribute.type !== schema.published.get(code)) {
      fail(field, 'other_type', `The attribute '${code}' has another type here`);
      continue;
    }
    let local = value;
    if (attribute.type === 'entity_reference') {
      const references = await localReferences(tx, run, value);
      for (const id of references.missing) {
        fail(field, 'missing_reference', `The record ${id} it refers to could not be received`);
      }
      local = references.value;
    } else if (attribute.type === 'asset_reference') {
      const references = await localAssetReferences(tx, run, value);
      for (const id of references.missing) {
        fail(field, 'missing_asset', `The asset ${id} it refers to could not be received`);
      }
      local = references.value;
    }
    try {
      await version.inSavepoint(record, async savepoint => {
        if (local !== undefined) {
          await setValue(savepoint, context, address(attribute, locale, scope), local, {
            skipUnchanged: true
          });
        } else {
          await removeValue(savepoint, context, address(attribute, locale, scope));
        }
      });
    } catch (error) {
      fail(
        field,
        error instanceof OwnershipError ? 'source_not_allowed' : 'invalid_value',
        messageOf(error)
      );
    }
  }

  // What is for a channel or catalog that is not received now stays
  const catalogs = new Set(['', ...run.catalogs.values()]);
  const channels = new Set(['', ...run.channels.values()]);
  for (const candidate of await tx.values.listCandidates(workspace, [entityId])) {
    const { attribute_id, locale, catalog, channel } = candidate;
    if (
      candidate.source === source &&
      catalogs.has(catalog) &&
      channels.has(channel) &&
      !wanted.has(JSON.stringify([attribute_id, locale, catalog, channel]))
    ) {
      await removeValue(record, context, {
        entityId,
        attributeId: attribute_id,
        locale,
        catalog,
        channel,
        source
      });
    }
  }

  for (const { system, id } of item.data.identifiers) {
    const holder = await tx.externalIdentifiers.findEntityId(workspace, system, id);
    if (holder === entityId) continue;
    if (holder !== null) {
      fail(null, 'identifier_taken', `Another record here has the ${system} identifier '${id}'`);
      continue;
    }
    try {
      await requireIdentifierType(tx, workspace, entity.entity_type_id, system, id);
    } catch (error) {
      if (!(error instanceof IdentifierTypeError)) throw error;
      fail(null, error.code, error.message);
      continue;
    }
    await tx.externalIdentifiers.add({
      workspace_id: workspace,
      system,
      id,
      entity_id: entityId,
      created_at: new Date()
    });
    await recordHistory(tx, await version.open(tx), [
      identifierChange(entityId, system, id, false)
    ]);
  }

  const changeContext = async () => ({
    workspaceId: workspace,
    actor: run.userId,
    changeSet: await version.open(tx)
  });
  const { links, failures } = await receiveLinks(
    tx,
    linkRun(run),
    entityId,
    item.data,
    received.links,
    changeContext
  );
  const { relations, failures: relationFailures } = await receiveRelations(
    tx,
    {
      workspace,
      sourceWorkspace: publication.workspace_id,
      publishedRecords: run.publishedRecords
    },
    entityId,
    item.data.relations ?? [],
    received.relations,
    changeContext,
    work =>
      version.inSavepoint(tx, async savepoint =>
        work(savepoint, {
          workspaceId: workspace,
          actor: run.userId,
          changeSet: await version.open(savepoint)
        })
      )
  );
  const { placements, failures: placementFailures } = await receivePlacements(
    tx,
    workspace,
    run.placements,
    entityId,
    item.data.placements ?? [],
    received.placements,
    changeContext
  );
  for (const { code, message } of [...failures, ...relationFailures, ...placementFailures]) {
    fail(null, code, message);
  }

  for (const id of staleRecords) await rebuildProjection(record, workspace, id);
  // With errors it is applied again next time, so what failed is tried again
  const hash = errors.length === 0 ? item.hash : null;
  const updated = { ...received, ...structure, hash, links, relations, placements };
  if (!isDeepStrictEqual(received, updated)) {
    await tx.workspacePublications.putReceived(updated);
  }
  return { errors, changed: version.changed(), unchanged: !version.changed() };
};

/** Archives a record that is no longer published. Its values, catalogs and history stay. */
const withdraw = async (tx: DatabaseAdapter, run: RunContext, received: ReceivedRecordDb) => {
  const { workspace } = run;
  const entity = await tx.entities.getEntityForUpdate(workspace, received.entity_id);
  const now = new Date();
  const archives = entity !== null && entity.status !== 'archived';
  if (archives) {
    const updated: EntityDb = { ...entity, status: 'archived', updated_at: now };
    await tx.entities.updateEntity(updated);
    await onArchived(tx, workspace, entity.id, run.userId);
    await tx.listings.setArchiveDetails(workspace, entity.id, {
      archived_by: run.userId,
      reason: null,
      note: `Withdrawn by ${run.upstreamName}`,
      redirect_url: null
    });
    await recordEntityEvent(
      tx,
      { workspaceId: workspace, actor: run.userId, changeSet: await recordVersion(run).open(tx) },
      'update',
      entity,
      updated
    );
    await rebuildProjection(tx, workspace, entity.id);
  }
  await tx.workspacePublications.putReceived({
    ...received,
    withdrawn_at: now,
    status_before: archives ? entity.status : null
  });
  return archives;
};

/**
 * What was received as part of a selection and is neither among the records of a version nor among
 * those it leaves as they are.
 */
export const withdrawnRecords = (
  received: readonly ReceivedRecordDb[],
  published: ReadonlySet<string>,
  kept: ReadonlySet<string>
) =>
  received.filter(
    record =>
      record.role === 'selected' &&
      record.withdrawn_at === null &&
      !record.detached &&
      !published.has(record.source_id) &&
      !kept.has(record.source_id)
  );

/**
 * Applies a version in the receiving workspace: what its schema lacks, then the assets, the
 * records, their values, asset links, relations and category placements, and at last what was withdrawn. Everything is written as the source of the upstream
 * workspace, so what was edited here stays. Runs as the user who applied or accepted it.
 */
export const createPublicationApplyJob = (
  db: DatabaseAdapter,
  storage: FileStorage
): JobDefinition<z.infer<typeof publicationApplyJobType.payloadSchema>> => ({
  ...publicationApplyJobType,
  handler: async context => {
    const { runId, workspaceId, payload, signal } = context;
    const { publication_id: id, number } = payload;
    const version = await db.workspacePublications.getVersion(id, number);
    const model = await db.workspacePublications.getModel(id, number);
    if (version === null || model === null || workspaceId === null || context.createdBy === null) {
      throw new PermanentJobError('The version is gone');
    }
    const caller = {
      workspaceId,
      userId: context.createdBy,
      tokenId: version.apply_token_id
    };

    /** Checks that the version is still the one to apply, holding off others until the commit. */
    const current = async (tx: DatabaseAdapter) => {
      signal.throwIfAborted();
      const publication = await tx.workspacePublications.getPublicationForUpdate(id);
      if (publication?.target_workspace_id !== workspaceId || publication.status !== 'active') {
        throw new PermanentJobError('The workspaces are no longer connected');
      }
      const latest = await tx.workspacePublications.getVersion(id, number);
      const requested = await tx.workspacePublications.requestedVersion(id);
      if (latest?.apply_run_id !== runId || (requested !== null && requested > number)) {
        throw new Superseded();
      }
      await jobCaller(tx, caller, mayReceive);
      return publication;
    };

    let checkpoint = (context.checkpoint as Checkpoint | null) ?? {
      phase: payload.content_only ? 'categories' : 'schema',
      ordinal: -1
    };
    const advance = (next: Checkpoint) => {
      checkpoint = next;
      return next;
    };

    try {
      const publication = await db.core.transaction(current);
      const event = asCaller(await jobCaller(db, caller, mayReceive));
      const target = { event, storage, workspace: workspaceId };
      const published = await db.workspacePublications.listItemIds(id, number);
      const publishedIds = new Set(published.map(item => item.source_id));
      const keptIds = new Set(await db.workspacePublications.getKeptIds(id, number));

      if (checkpoint.phase === 'schema') {
        const previous = await previousModel(db, publication, number);
        const plan = await planSchema({ db, ...target }, model, previous);
        if (plan.report.problems.length > 0) {
          const [first] = plan.report.problems;
          throw new PermanentJobError(
            `The schema could not be extended: ${first!.key}: ${first!.message}` +
              (plan.report.problems.length > 1
                ? ` (and ${plan.report.problems.length - 1} more)`
                : '')
          );
        }
        await context.commitChunk(async tx => {
          await current(tx);
          if (plan.document !== null) {
            const { applied } = await importModel({
              db: tx,
              ...target,
              document: plan.document,
              remove: false,
              apply: { discardValues: false, planHash: plan.report.plan_hash }
            });
            // Rolls the chunk back; another attempt plans again
            if (!applied) throw new Error('The schema changed while the version was applied');
          }
          return {
            done: 0,
            total: published.length,
            checkpoint: { phase: 'assets', ordinal: -1 } satisfies Checkpoint
          };
        });
        advance({ phase: 'assets', ordinal: -1 });
      }

      const assetScope = {
        workspace: workspaceId,
        sourceWorkspace: publication.workspace_id,
        locales: new Set((await db.locales.listLocales(workspaceId)).map(locale => locale.code))
      };

      const assetRun = { ...assetScope, userId: caller.userId };
      while (checkpoint.phase === 'assets') {
        const items = await db.workspacePublications.listAssets(
          id,
          number,
          checkpoint.ordinal,
          APPLY_CHUNK_ASSETS
        );
        const last = items.at(-1);
        const next: Checkpoint =
          last === undefined
            ? { phase: 'categories', ordinal: -1 }
            : { phase: 'assets', ordinal: last.ordinal };
        const staged: StagedAsset[] = [];
        const used = new Set<string>();
        const replaced: AssetResult['replaced'] = [];
        const replacedLocaleFiles: AssetResult['replacedLocaleFiles'] = [];
        try {
          for (const item of items) {
            signal.throwIfAborted();
            staged.push(await stageAsset(db, storage, assetRun, item));
          }
          await context.commitChunk(async tx => {
            await current(tx);
            const errors: JobRecordErrorInput[] = [];
            let changed = 0;
            for (const one of staged) {
              const result = await receiveAsset(tx, assetRun, one);
              errors.push(...result.errors);
              if (result.changed) changed++;
              for (const key of result.used) used.add(key);
              replaced.push(...result.replaced);
              replacedLocaleFiles.push(...result.replacedLocaleFiles);
            }
            return { done: 0, changed, errors, checkpoint: next };
          });
        } catch (error) {
          await discardStaged(storage, workspaceId, staged);
          throw error;
        }
        await discardStaged(storage, workspaceId, staged, used);
        for (const file of replaced) await removeReplacedFile(db, storage, workspaceId, file);
        await removeReplacedLocaleFiles(db, storage, workspaceId, replacedLocaleFiles);
        advance(next);
      }

      if (checkpoint.phase === 'categories') {
        const offer = await db.workspacePublications.getOffer(id, number);
        await context.commitChunk(async tx => {
          const locked = await current(tx);
          const { mappings } = locked;
          const plan = await planCategories(tx, workspaceId, offer, mappings.category_trees);
          const category_trees = await createCategories(tx, event, workspaceId, plan);
          if (!isDeepStrictEqual(category_trees, mappings.category_trees)) {
            await tx.workspacePublications.updatePublication({
              ...locked,
              mappings: { ...mappings, category_trees }
            });
          }
          return {
            done: 0,
            total: published.length,
            checkpoint: { phase: 'records', ordinal: -1 } satisfies Checkpoint
          };
        });
        advance({ phase: 'records', ordinal: -1 });
      }

      const upstream = await db.workspaces.getWorkspace(publication.workspace_id);
      const run: RunContext = {
        workspace: workspaceId,
        publication,
        source: upstreamSource(publication.workspace_id),
        upstreamName: upstream?.name ?? publication.workspace_id,
        userId: caller.userId,
        tokenId: caller.tokenId,
        runId,
        schema: await loadSchema(db, workspaceId, model),
        publishedRecords: publishedIds,
        ...(await loadScopes(db, workspaceId, publication.mappings)),
        // Loaded after the categories that were missing have been created
        placements: await loadPlacementTargets(db, workspaceId, publication.mappings.category_trees)
      };

      for (const phase of ['records', 'values'] as const) {
        while (checkpoint.phase === phase) {
          const items = await db.workspacePublications.listItems(
            id,
            number,
            checkpoint.ordinal,
            APPLY_CHUNK_RECORDS
          );
          const last = items.at(-1);
          const next: Checkpoint =
            last === undefined
              ? { phase: phase === 'records' ? 'values' : 'withdrawals', ordinal: -1 }
              : { phase, ordinal: last.ordinal };
          await context.commitChunk(async tx => {
            await current(tx);
            const reading = withCachedReads(tx, MODEL_READS);
            const errors: JobRecordErrorInput[] = [];
            const counts = { changed: 0, failed: 0, unchanged: 0 };
            for (const item of items) {
              if (phase === 'records') {
                const problems = await receiveRecord(reading, run, item);
                errors.push(...problems);
                if (problems.length > 0) counts.failed++;
                continue;
              }
              const result = await receiveValues(reading, run, item);
              errors.push(...result.errors);
              if (result.changed) counts.changed++;
              if (result.unchanged) counts.unchanged++;
              if (result.errors.length > 0) counts.failed++;
            }
            return {
              done: phase === 'values' ? items.length : 0,
              ...counts,
              errors,
              checkpoint: next
            };
          });
          advance(next);
        }
      }

      while (checkpoint.phase === 'withdrawals') {
        let finished = false;
        await context.commitChunk(async tx => {
          await current(tx);
          const left = withdrawnRecords(
            await tx.workspacePublications.listReceived(workspaceId, publication.workspace_id),
            publishedIds,
            keptIds
          );
          let changed = 0;
          for (const received of left.slice(0, APPLY_CHUNK_RECORDS)) {
            if (await withdraw(tx, run, received)) changed++;
          }
          finished = left.length <= APPLY_CHUNK_RECORDS;
          if (finished) {
            await tx.workspacePublications.markApplied(id, number, new Date());
            await tx.workspacePublications.deleteItemsBefore(id, number);
          }
          return {
            done: 0,
            changed,
            checkpoint: {
              phase: finished ? 'done' : 'withdrawals',
              ordinal: -1
            } satisfies Checkpoint
          };
        });
        if (finished) advance({ phase: 'done', ordinal: -1 });
      }
      return null;
    } catch (error) {
      if (error instanceof Superseded) return { superseded: true };
      throw error;
    }
  }
});
