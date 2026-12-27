import {
  IMPORT_JOB_TYPE,
  type ImportPayload,
  importPayloadSchema
} from '@hyllahq/api-types/transfersContract';
import type { DatabaseAdapter } from '../../db/database';
import { MODEL_READS, RECORD_READS, withCachedReads } from '../../db/cachedReads';
import { DatabaseError } from '../../db/databaseError';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import { AttributeValueError } from '@hyllahq/api-types/attributeTypes/definition';
import { refreshCompleteness } from '../completeness/completenessService';
import { ORPCError } from '@orpc/server';
import { enqueueJob } from '../jobs/enqueueJob';
import { assetFetchDefinition } from './assetFetchDefinition';
import { assignCategory } from '../categories/classificationService';
import { applyEtimFamily } from '../etim/etimFeatureService';
import type { ChangeRequestItemDb } from '../changeRequests/db/changeRequestsDatabase';
import { type Address, valueKey } from '../changeRequests/proposedValues';
import { notifyRunProposed, proposeFromSource } from '../changeRequests/runProposals';
import type { CategoryDb } from '../categories/db/categoriesDatabase';
import { createRecord, insertRootEntity, newRootEntity } from '../entities/createEntity';
import { createRelationChecked, RelationRuleError } from '../relations/relationService';
import { entityDepth, VariantError } from '../variants/variantTree';
import { identifierChange } from '../externalIdentifiers/identifierHistory';
import {
  IdentifierTypeError,
  requireIdentifierType
} from '../externalIdentifiers/identifierService';
import { type ChangeSetHandle, openChangeSet, recordHistory } from '../history/historyService';
import type { JobRecordErrorInput } from '../jobs/db/jobsDatabase';
import type { JobDefinition } from '../jobs/jobDefinition';
import { PermanentJobError } from '../jobs/jobRetry';
import {
  applyRules,
  OwnershipError,
  rebuildProjection,
  removeValue,
  setValue,
  ValueError,
  type WriteContext
} from '../values/valueService';
import { groupsByAttribute } from '../workspace/recordAccess';
import { CellError } from '@hyllahq/api-types/attributeTypes/definition';
import {
  type AttributeColumn,
  isAssetColumn,
  type CategoryColumn,
  isAttributeColumn,
  isCategoryColumn,
  isParentColumn,
  isRelationColumn,
  type ParentColumn,
  type RelationColumn
} from './columnKinds';
import {
  cellItems,
  isEmptyJsonValue,
  MappingError,
  mapCell,
  mapJsonValue,
  rowHash
} from './importMapping';
import { cellFingerprint, type InputRecord, openRecords } from './importRecords';
import { createProblem, recordRights, runAccess, toStoredScope } from './transferSupport';

/** Rows per transaction. Small enough that a SQLite transaction stays short. */
export const IMPORT_CHUNK_ROWS = 50;

/** The position of the last record applied. */
type Checkpoint = { row: number };

type Column = {
  /** Where the cell of the column is among the cells of a record */
  index: number;
  attribute: AttributeDb;
  mapping: AttributeColumn;
  locale: string;
  catalog: string;
  channel: string;
  field: string;
};

type RowResult = {
  errors: JobRecordErrorInput[];
  changed: boolean;
  proposed: boolean;
  unchanged: boolean;
};

/** What an import is called in versions and change requests. */
const titleOf = (fileName: string) => `Import of ${fileName}`;

const isValueError = (error: unknown) =>
  error instanceof ValueError || error instanceof AttributeValueError || error instanceof CellError;

/**
 * Sets the values of a CSV file, or of JSON records pushed by an upstream system, on the records
 * their identifier names, as the source of the import. Each row is one version of its record. A
 * row the source applied before, unchanged and under the same mapping, is skipped. A value that
 * fails is reported with its row and the rest still apply. An empty cell leaves the value as it
 * is, or with `clear_empty` removes the source's own value; a property a JSON record leaves out
 * always leaves it. Values the change policy has the user propose are submitted for approval, a
 * change request for each record, and become those of the source when approved. The run acts with
 * the rights of the user who started it.
 */
export const createImportJob = (db: DatabaseAdapter): JobDefinition<ImportPayload> => ({
  type: IMPORT_JOB_TYPE,
  payloadSchema: importPayloadSchema,
  handler: async context => {
    const { payload } = context;
    const { workspaceId, userId, access } = await runAccess(
      db,
      context.workspaceId,
      context.createdBy,
      payload
    );
    const file = await db.jobFiles.getFile(workspaceId, payload.file_id);
    if (file === null) throw new PermanentJobError('The file to import is gone');

    const readRecords = await openRecords(
      db,
      file.id,
      payload.format,
      payload.match.column,
      payload.columns.map(mapping => mapping.column)
    );
    const columnKind = payload.format === 'csv' ? 'column' : 'field';
    const columns: Column[] = [];
    const categoryColumns: { index: number; mapping: CategoryColumn }[] = [];
    const relationColumns: { index: number; mapping: RelationColumn }[] = [];
    let parentColumn: { index: number; mapping: ParentColumn } | null = null;
    const treeCategories = new Map<string, Map<string, CategoryDb>>();
    const etimTrees = new Set<string>();
    for (const [index, mapping] of payload.columns.entries()) {
      if (isCategoryColumn(mapping)) {
        categoryColumns.push({ index, mapping });
        if (!treeCategories.has(mapping.tree_code)) {
          const categories = await db.categories.listCategories(workspaceId, mapping.tree_code);
          treeCategories.set(mapping.tree_code, new Map(categories.map(c => [c.code, c])));
          if ((await db.categories.getTree(workspaceId, mapping.tree_code))?.source === 'etim') {
            etimTrees.add(mapping.tree_code);
          }
        }
        continue;
      }
      if (isRelationColumn(mapping)) {
        relationColumns.push({ index, mapping });
        continue;
      }
      if (isParentColumn(mapping)) {
        parentColumn = { index, mapping };
        continue;
      }
      if (!isAttributeColumn(mapping)) continue;
      const attribute = await db.attributes.getAttribute(workspaceId, mapping.attribute_id);
      if (attribute === null) {
        throw new PermanentJobError(`The attribute of column '${mapping.column}' is gone`);
      }
      const locale = mapping.locale ?? '*';
      const catalog = mapping.catalog ?? '*';
      const channel = mapping.channel ?? '*';
      columns.push({
        index,
        attribute,
        mapping,
        locale: toStoredScope(locale),
        catalog: toStoredScope(catalog),
        channel: toStoredScope(channel),
        field: `${attribute.code}:${locale}:${catalog}:${channel}`
      });
    }
    const groups = await groupsByAttribute(db, workspaceId);
    const create = payload.create;
    // Only values can be proposed by an import; the rest of a row is left to those who may save
    const proposesAll = access.proposals?.all === true;
    const [linkCode, linkMessage] = proposesAll
      ? [
          'must_propose',
          'Your changes must be proposed for review, which an import does for values'
        ]
      : ['forbidden', 'You do not have access to change this record'];
    const proposer = { workspaceId, userId, token: payload.token_id, access };
    const title = titleOf(file.name);
    const notCreatable = create === null ? null : createProblem(access, create.catalog_codes);
    // Emptying cells changes what a row asks for, so it is part of what a row is compared by
    const runHash = `${payload.mapping_hash}:${payload.clear_empty ? 'clear' : 'keep'}`;

    let checkpoint = (context.checkpoint as Checkpoint | null) ?? null;
    if (checkpoint === null) {
      let total = 0;
      for await (const _ of readRecords()) total++;
      checkpoint = { row: 0 };
      const start = checkpoint;
      await context.commitChunk(async () => ({
        done: 0,
        total,
        checkpoint: start
      }));
    }

    /** The axis values the cells of a row give a new variant under the parent. */
    const axisValuesOf = async (tx: DatabaseAdapter, parentId: string, input: InputRecord) => {
      const parent = await tx.entities.getEntity(workspaceId, parentId);
      const definition =
        parent?.variant_definition_id == null
          ? null
          : await tx.variants.getDefinition(workspaceId, parent.variant_definition_id);
      if (parent === null || definition === null) {
        throw new VariantError('The parent has no variant definition, so it cannot have variants');
      }
      const level = definition.levels[await entityDepth(tx, workspaceId, parentId)];
      if (!level) throw new VariantError('The parent is at the last level of its variant tree');
      const values: Record<string, unknown> = {};
      for (const axis of level.axes) {
        const column = columns.find(candidate => candidate.attribute.id === axis);
        const cell = column === undefined ? undefined : input.cells[column.index];
        const empty =
          cell === undefined ||
          cell.kind === 'absent' ||
          (cell.kind === 'csv' ? cell.text.trim() === '' : isEmptyJsonValue(cell.value));
        if (column === undefined || cell === undefined || empty) {
          const attribute = await tx.attributes.getAttribute(workspaceId, axis);
          throw new VariantError(`No value for the axis ${attribute?.code ?? axis}`);
        }
        values[axis] =
          cell.kind === 'csv'
            ? await mapCell(tx, workspaceId, column.attribute, column.mapping, cell.text)
            : await mapJsonValue(
                tx,
                workspaceId,
                column.attribute,
                column.mapping,
                (cell as { value: unknown }).value
              );
      }
      return values;
    };

    /** Applies one row: its errors, and whether it changed anything or was skipped unchanged. */
    const importRow = async (tx: DatabaseAdapter, input: InputRecord): Promise<RowResult> => {
      const { ref: recordRef, key } = input;
      const rowError = (code: string, message: string): JobRecordErrorInput => ({
        record_ref: recordRef,
        record_key: key === '' ? null : key,
        entity_id: null,
        field: null,
        code,
        message
      });
      const failed = (code: string, message: string): RowResult => ({
        errors: [rowError(code, message)],
        changed: false,
        proposed: false,
        unchanged: false
      });
      if (key === '') return failed('missing_identifier', 'The row has no identifier');

      const hash = rowHash(runHash, key, input.cells.map(cellFingerprint));
      let entityId = await tx.externalIdentifiers.findEntityId(
        workspaceId,
        payload.match.system,
        key
      );
      if (entityId !== null && !payload.reapply) {
        const last = await tx.importSources.getFingerprint(workspaceId, payload.source, key);
        if (last?.entity_id === entityId && last.hash === hash) {
          return { errors: [], changed: false, proposed: false, unchanged: true };
        }
      }

      // The row is one version, opened by the first change it makes
      let changeSet: ChangeSetHandle | undefined;
      const lazyChangeSet = async (on: DatabaseAdapter) => {
        changeSet ??= await openChangeSet(on, {
          workspaceId,
          actor: userId,
          token: payload.token_id,
          job: context.runId,
          source: payload.source,
          message: title
        });
        return changeSet;
      };
      /** Runs work that rolls back alone, with the change set it opened, if it fails. */
      const inSavepoint = async <T>(work: (savepoint: DatabaseAdapter) => Promise<T>, on = tx) => {
        const before = changeSet;
        try {
          return await on.core.savepoint(work);
        } catch (error) {
          changeSet = before;
          throw error;
        }
      };

      let changed = false;
      // A record the row creates without `createRecord`, which would run the rules on it
      let insertedRoot = false;
      const errors: JobRecordErrorInput[] = [];
      const columnError = (column: string, entity: string | null, code: string, message: string) =>
        errors.push({
          ...rowError(code, message),
          entity_id: entity,
          field: column
        });

      // The parent named by the row, if any: a new record becomes its variant
      let parentId: string | null = null;
      const parentCell = parentColumn === null ? undefined : input.cells[parentColumn.index];
      if (parentColumn !== null && parentCell !== undefined && parentCell.kind !== 'absent') {
        try {
          const [parentKey] = cellItems(parentCell);
          if (parentKey !== undefined) {
            parentId = await tx.externalIdentifiers.findEntityId(
              workspaceId,
              parentColumn.mapping.system,
              parentKey
            );
            if (parentId === null) {
              throw new MappingError(
                'unknown_parent',
                `No record has ${parentColumn.mapping.system} identifier '${parentKey}'`
              );
            }
          }
        } catch (error) {
          if (!(error instanceof MappingError)) throw error;
          if (entityId === null) {
            return {
              errors: [
                {
                  ...rowError(error.code, error.message),
                  field: parentColumn.mapping.column
                }
              ],
              changed: false,
              proposed: false,
              unchanged: false
            };
          }
          columnError(parentColumn.mapping.column, entityId, error.code, error.message);
        }
      }

      if (entityId === null) {
        if (create === null) {
          return failed(
            'unknown_record',
            `No record has ${payload.match.system} identifier '${key}'`
          );
        }
        if (proposesAll) {
          return failed(
            'must_propose',
            'Your changes must be proposed for review, which a new record cannot be'
          );
        }
        if (notCreatable !== null) return failed('create_failed', notCreatable);
        if (parentId !== null) {
          const parent = parentId;
          const parentRights = await recordRights(tx, access, workspaceId, parent, 'data.edit');
          if (!parentRights.record) {
            return failed('forbidden', 'You do not have access to the parent record');
          }
          try {
            const axisValues = await axisValuesOf(tx, parent, input);
            const created = await inSavepoint(async savepoint => {
              const entity = await createRecord(
                savepoint,
                {
                  workspaceId,
                  actor: userId,
                  token: payload.token_id,
                  job: context.runId,
                  source: payload.source,
                  message: title
                },
                {
                  entity_type_id: (await savepoint.entities.getEntity(workspaceId, parent))!
                    .entity_type_id,
                  parent_id: parent,
                  axis_values: axisValues,
                  status: 'draft',
                  catalog_codes: [],
                  values: []
                },
                async (within, set, entity) => {
                  await requireIdentifierType(
                    within,
                    workspaceId,
                    entity.entity_type_id,
                    payload.match.system,
                    key
                  );
                  await within.externalIdentifiers.add({
                    workspace_id: workspaceId,
                    system: payload.match.system,
                    id: key,
                    entity_id: entity.id,
                    created_at: entity.created_at
                  });
                  await recordHistory(within, set, [
                    identifierChange(entity.id, payload.match.system, key, false)
                  ]);
                },
                access
              );
              await refreshCompleteness(savepoint, workspaceId, entity.id);
              return entity;
            });
            entityId = created.id;
            changed = true;
          } catch (error) {
            if (error instanceof MappingError || error instanceof IdentifierTypeError) {
              return failed(error.code, error.message);
            }
            if (
              error instanceof ORPCError ||
              error instanceof VariantError ||
              error instanceof DatabaseError ||
              isValueError(error)
            ) {
              return failed(
                'variant_failed',
                `The variant could not be created: ${(error as Error).message}`
              );
            }
            throw error;
          }
        } else {
          const entity = newRootEntity(
            workspaceId,
            create.entity_type_id,
            create.family_id,
            'draft'
          );
          try {
            await inSavepoint(async savepoint => {
              await requireIdentifierType(
                savepoint,
                workspaceId,
                create.entity_type_id,
                payload.match.system,
                key
              );
              const set = await lazyChangeSet(savepoint);
              await insertRootEntity(
                savepoint,
                { workspaceId, actor: userId, changeSet: set },
                entity,
                create.catalog_codes
              );
              await savepoint.externalIdentifiers.add({
                workspace_id: workspaceId,
                system: payload.match.system,
                id: key,
                entity_id: entity.id,
                created_at: entity.created_at
              });
              await recordHistory(savepoint, set, [
                identifierChange(entity.id, payload.match.system, key, false)
              ]);
              await refreshCompleteness(savepoint, workspaceId, entity.id);
            });
          } catch (error) {
            if (error instanceof IdentifierTypeError) return failed(error.code, error.message);
            if (!(error instanceof DatabaseError)) throw error;
            return failed('create_failed', `The record could not be created: ${error.message}`);
          }
          entityId = entity.id;
          changed = true;
          insertedRoot = true;
        }
      } else if (parentId !== null && parentColumn !== null) {
        const current = await tx.entities.getEntity(workspaceId, entityId);
        if (current?.parent_id !== parentId) {
          columnError(
            parentColumn.mapping.column,
            entityId,
            'parent_mismatch',
            'The record already exists under another parent, or none; it is not moved'
          );
        }
      }

      const target = entityId;
      // From here the row only writes values, so the record is read once
      const record = withCachedReads(tx, RECORD_READS);
      const rights = await recordRights(tx, access, workspaceId, target, 'data.edit');
      // The axis values name a variant; they are set when it is created, not by a later row
      const targetEntity = await tx.entities.getEntity(workspaceId, target);
      const axisIds = new Set<string>();
      if (targetEntity?.parent_id != null && targetEntity.variant_definition_id !== null) {
        const definition = await tx.variants.getDefinition(
          workspaceId,
          targetEntity.variant_definition_id
        );
        const depth = await entityDepth(tx, workspaceId, target);
        for (const axis of definition?.levels[depth - 1]?.axes ?? []) axisIds.add(axis);
      }
      const mayEdit = rights.record;
      const placeCategories = async (entries: typeof categoryColumns) => {
        for (const { index, mapping } of entries) {
          const cell = input.cells[index] ?? { kind: 'absent' };
          if (cell.kind === 'absent') continue;
          try {
            const codes = cellItems(cell);
            if (codes.length > 0 && !mayEdit) {
              columnError(mapping.column, target, linkCode, linkMessage);
              continue;
            }
            const categories = treeCategories.get(mapping.tree_code);
            for (const code of codes) {
              const category = categories?.get(code);
              if (category === undefined) {
                columnError(
                  mapping.column,
                  target,
                  'unknown_category',
                  `Category tree ${mapping.tree_code} has no category '${code}'`
                );
                continue;
              }
              const added = await inSavepoint(async savepoint =>
                assignCategory(
                  savepoint,
                  {
                    workspaceId,
                    actor: userId,
                    changeSet: await lazyChangeSet(savepoint)
                  },
                  target,
                  category
                )
              );
              if (added) changed = true;
              if (etimTrees.has(mapping.tree_code)) {
                try {
                  const placed = await inSavepoint(async savepoint =>
                    applyEtimFamily(
                      savepoint,
                      {
                        workspaceId,
                        actor: userId,
                        changeSet: await lazyChangeSet(savepoint)
                      },
                      target
                    )
                  );
                  if (placed.changed) changed = true;
                } catch (error) {
                  if (!(error instanceof ORPCError)) throw error;
                  columnError(mapping.column, target, 'etim_family', error.message);
                }
              }
            }
          } catch (error) {
            if (!(error instanceof MappingError)) throw error;
            columnError(mapping.column, target, error.code, error.message);
          }
        }
      };
      // ETIM classes come first: the family of a class decides which values a record may hold
      await placeCategories(
        categoryColumns.filter(({ mapping }) => etimTrees.has(mapping.tree_code))
      );
      // Rebuilt once after the row's values, not after each of them
      const staleRecords = new Set<string>();
      /** The values the change policy has the user propose */
      const covered: { address: Address; field: string; item: ChangeRequestItemDb }[] = [];
      for (const column of columns) {
        const cell = input.cells[column.index] ?? { kind: 'absent' };
        if (cell.kind === 'absent' || axisIds.has(column.attribute.id)) continue;
        const write: WriteContext = {
          workspaceId,
          actor: userId,
          token: payload.token_id,
          job: context.runId,
          // Where the value was read, so it can be found again in the file
          rawRef: `${file.name}, ${recordRef}, ${columnKind} '${column.mapping.column.trim()}'`,
          lazyChangeSet,
          staleRecords
        };
        const valueError = (code: string, message: string) =>
          errors.push({
            ...rowError(code, message),
            entity_id: target,
            field: column.field
          });
        const address = {
          entityId: target,
          attributeId: column.attribute.id,
          locale: column.locale,
          catalog: column.catalog,
          channel: column.channel,
          source: payload.source
        };
        const empty = cell.kind === 'csv' ? cell.text.trim() === '' : isEmptyJsonValue(cell.value);
        if (empty && !payload.clear_empty) continue;
        if (
          empty &&
          (await tx.values.getCandidate({
            workspace_id: workspaceId,
            entity_id: target,
            attribute_id: address.attributeId,
            locale: address.locale,
            catalog: address.catalog,
            channel: address.channel,
            source: address.source
          })) === null
        ) {
          continue;
        }
        const attributeGroups = groups.get(column.attribute.id) ?? [];
        if (rights.proposes(column, attributeGroups)) {
          const place = {
            attribute_id: column.attribute.id,
            locale: column.locale,
            catalog: column.catalog,
            channel: column.channel
          };
          try {
            const value = empty
              ? null
              : cell.kind === 'csv'
                ? await mapCell(tx, workspaceId, column.attribute, column.mapping, cell.text)
                : await mapJsonValue(tx, workspaceId, column.attribute, column.mapping, cell.value);
            covered.push({
              address: place,
              field: column.field,
              item: {
                ...place,
                request_id: '',
                value,
                base_value: null,
                source: payload.source,
                raw_ref: write.rawRef ?? null,
                inputs_hash: null
              }
            });
          } catch (error) {
            if (error instanceof MappingError) valueError(error.code, error.message);
            else if (isValueError(error)) valueError('invalid_value', (error as Error).message);
            else throw error;
          }
          continue;
        }
        if (!rights.value(column, attributeGroups)) {
          valueError('forbidden', 'You do not have access to change this value');
          continue;
        }
        try {
          // A value that fails takes back only its own changes
          await inSavepoint(async savepoint => {
            const wrote = empty
              ? await removeValue(savepoint, write, address)
              : await setValue(
                  savepoint,
                  write,
                  address,
                  cell.kind === 'csv'
                    ? await mapCell(
                        savepoint,
                        workspaceId,
                        column.attribute,
                        column.mapping,
                        cell.text
                      )
                    : await mapJsonValue(
                        savepoint,
                        workspaceId,
                        column.attribute,
                        column.mapping,
                        cell.value
                      ),
                  { skipUnchanged: true }
                );
            if (wrote) changed = true;
          }, record);
        } catch (error) {
          if (error instanceof MappingError) valueError(error.code, error.message);
          else if (error instanceof OwnershipError) valueError('source_not_allowed', error.message);
          else if (isValueError(error)) valueError('invalid_value', (error as Error).message);
          else throw error;
        }
      }

      // Categories are only added to, and relations only created; what is there stays
      await placeCategories(
        categoryColumns.filter(({ mapping }) => !etimTrees.has(mapping.tree_code))
      );
      for (const { index, mapping } of relationColumns) {
        const cell = input.cells[index] ?? { kind: 'absent' };
        if (cell.kind === 'absent') continue;
        try {
          const keys = cellItems(cell);
          if (keys.length > 0 && !mayEdit) {
            columnError(mapping.column, target, linkCode, linkMessage);
            continue;
          }
          const type = await tx.relations.getType(workspaceId, mapping.relation_type_code);
          if (type === null) {
            throw new PermanentJobError(`The relation type of column '${mapping.column}' is gone`);
          }
          for (const relatedKey of keys) {
            const other = await tx.externalIdentifiers.findEntityId(
              workspaceId,
              mapping.system,
              relatedKey
            );
            if (other === null) {
              columnError(
                mapping.column,
                target,
                'unknown_relation_target',
                `No record has ${mapping.system} identifier '${relatedKey}'`
              );
              continue;
            }
            const [source_id, target_id] =
              mapping.direction === 'incoming' ? [other, target] : [target, other];
            const existing = await tx.relations.listForEntity(workspaceId, target);
            if (
              existing.some(
                relation =>
                  relation.type_code === type.code &&
                  relation.source_entity_id === source_id &&
                  relation.target_entity_id === target_id
              )
            ) {
              continue;
            }
            try {
              await inSavepoint(async savepoint =>
                createRelationChecked(
                  savepoint,
                  {
                    workspaceId,
                    actor: userId,
                    changeSet: await lazyChangeSet(savepoint)
                  },
                  type,
                  { source_id, target_id, data: {}, sort_order: 0 }
                )
              );
              changed = true;
            } catch (error) {
              if (error instanceof RelationRuleError) {
                columnError(mapping.column, target, 'relation_failed', error.message);
              } else if (error instanceof DatabaseError) {
                columnError(mapping.column, target, 'relation_failed', error.message);
              } else throw error;
            }
          }
        } catch (error) {
          if (!(error instanceof MappingError)) throw error;
          columnError(mapping.column, target, error.code, error.message);
        }
      }

      // Also when the row writes no values, which would otherwise run them
      if (insertedRoot) {
        await applyRules(
          tx,
          { workspaceId, job: context.runId, lazyChangeSet, staleRecords },
          target
        );
      }
      for (const id of staleRecords) await rebuildProjection(record, workspaceId, id);

      let proposed = false;
      if (covered.length > 0) {
        const outcome = await proposeFromSource(
          tx,
          proposer,
          context.runId,
          target,
          title,
          payload.source,
          covered,
          { again: payload.reapply }
        );
        proposed = outcome.proposed;
        for (const { address, field } of covered) {
          const message = outcome.refused.get(valueKey(address));
          if (message === undefined) continue;
          errors.push({ ...rowError('invalid_value', message), entity_id: target, field });
        }
      }

      // A row with errors is applied again next time, so what failed is tried again
      if (errors.length === 0) {
        await tx.importSources.putFingerprint({
          workspace_id: workspaceId,
          source: payload.source,
          record_key: key,
          entity_id: target,
          hash,
          run_id: context.runId,
          updated_at: new Date()
        });
      }
      return { errors, changed, proposed, unchanged: false };
    };

    let rows: InputRecord[] = [];
    const commit = async () => {
      if (rows.length === 0) return;
      const chunk = rows;
      rows = [];
      await context.commitChunk(async tx => {
        const reading = withCachedReads(tx, MODEL_READS);
        const errors: JobRecordErrorInput[] = [];
        let changed = 0;
        let proposed = 0;
        let failed = 0;
        let unchanged = 0;
        for (const input of chunk) {
          if (input.blank) continue;
          const result = await importRow(reading, input);
          errors.push(...result.errors);
          if (result.changed) changed++;
          if (result.proposed) proposed++;
          if (result.unchanged) unchanged++;
          if (result.errors.length > 0) failed++;
        }
        return {
          done: chunk.length,
          changed,
          proposed,
          failed,
          unchanged,
          errors,
          checkpoint: {
            row: (chunk.at(-1) as InputRecord).position
          } satisfies Checkpoint
        };
      });
    };

    for await (const row of readRecords()) {
      if (row.position <= checkpoint.row) continue;
      rows.push(row);
      if (rows.length >= IMPORT_CHUNK_ROWS) await commit();
    }
    await commit();
    await notifyRunProposed(
      db,
      { id: context.runId, workspace_id: workspaceId, created_by: userId },
      title
    );

    // The files named by URL are fetched by a run of their own, so this one is not held up
    if (payload.columns.some(isAssetColumn)) {
      await enqueueJob(
        db,
        assetFetchDefinition,
        { ...payload, import_run_id: context.runId, file_name: file.name },
        { workspaceId, createdBy: userId, dedupeKey: `assets:${context.runId}` }
      );
    }
    return null;
  },
  onFailed: async run => {
    const file = await db.jobFiles.getRunFile(run.id, 'import');
    await notifyRunProposed(db, run, titleOf(file?.name ?? ''));
  }
});
