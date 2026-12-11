import {
  type ColumnMapping,
  IMPORT_JOB_TYPE,
  type ImportPayload,
  importPayloadSchema
} from '@hyllahq/api-types/transfersContract';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import { AttributeValueError } from '../attributes/attributeValues';
import { refreshCompleteness } from '../completeness/completenessService';
import { insertRootEntity, newRootEntity } from '../entities/createEntity';
import { identifierChange } from '../externalIdentifiers/identifierHistory';
import { type ChangeSetHandle, openChangeSet, recordHistory } from '../history/historyService';
import type { JobRecordErrorInput } from '../jobs/db/jobsDatabase';
import type { JobDefinition } from '../jobs/jobDefinition';
import { PermanentJobError } from '../jobs/jobRetry';
import {
  OwnershipError,
  removeValue,
  setValue,
  ValueError,
  type WriteContext
} from '../values/valueService';
import { groupsByAttribute } from '../workspace/recordAccess';
import { isBlankRecord, readCsvRecords } from './csv';
import { CellError } from './csvValues';
import { MappingError, mapCell, rowHash } from './importMapping';
import {
  createProblem,
  readFileParts,
  recordRights,
  runAccess,
  toStoredScope
} from './transferSupport';

/** Rows per transaction. Small enough that a SQLite transaction stays short. */
export const IMPORT_CHUNK_ROWS = 50;

type Checkpoint = { row: number };

type Column = {
  index: number;
  attribute: AttributeDb;
  mapping: ColumnMapping;
  locale: string;
  channel: string;
  field: string;
};

type RowResult = { errors: JobRecordErrorInput[]; changed: boolean; unchanged: boolean };

/** The rows of a file after its header, numbered as a spreadsheet shows them: the header is 1. */
async function* dataRows(db: DatabaseAdapter, fileId: string) {
  let line = 0;
  for await (const record of readCsvRecords(readFileParts(db, fileId))) {
    line++;
    if (line > 1) yield { line, record };
  }
}

const readHeader = async (db: DatabaseAdapter, fileId: string) => {
  for await (const record of readCsvRecords(readFileParts(db, fileId))) {
    return record.map(column => column.trim());
  }
  return [];
};

const isValueError = (error: unknown) =>
  error instanceof ValueError || error instanceof AttributeValueError || error instanceof CellError;

/**
 * Sets the values of a CSV file on the records its identifier column names, as the source of the
 * import. Each row is one version of its record. A row the source applied before, unchanged and
 * under the same mapping, is skipped. A value that fails is reported with its row and the rest
 * still apply. An empty cell leaves the value as it is, or with `clear_empty` removes the
 * source's own value. The run acts with the rights of the user who started it.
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
      payload.token_grant
    );
    const file = await db.jobFiles.getFile(workspaceId, payload.file_id);
    if (file === null) throw new PermanentJobError('The file to import is gone');

    const header = await readHeader(db, file.id);
    const indexOf = (column: string) => {
      const index = header.indexOf(column.trim());
      if (index < 0) throw new PermanentJobError(`The file has no column '${column}'`);
      return index;
    };
    const keyIndex = indexOf(payload.match.column);
    const columns: Column[] = [];
    for (const mapping of payload.columns) {
      const attribute = await db.attributes.getAttribute(workspaceId, mapping.attribute_id);
      if (attribute === null) {
        throw new PermanentJobError(`The attribute of column '${mapping.column}' is gone`);
      }
      const locale = mapping.locale ?? '*';
      const channel = mapping.channel ?? '*';
      columns.push({
        index: indexOf(mapping.column),
        attribute,
        mapping,
        locale: toStoredScope(locale),
        channel: toStoredScope(channel),
        field: `${attribute.code}:${locale}:${channel}`
      });
    }
    const groups = await groupsByAttribute(db, workspaceId);
    const create = payload.create;
    const notCreatable = create === null ? null : createProblem(access, create.catalog_codes);
    // Emptying cells changes what a row asks for, so it is part of what a row is compared by
    const runHash = `${payload.mapping_hash}:${payload.clear_empty ? 'clear' : 'keep'}`;

    let checkpoint = (context.checkpoint as Checkpoint | null) ?? null;
    if (checkpoint === null) {
      let total = 0;
      for await (const _ of dataRows(db, file.id)) total++;
      checkpoint = { row: 1 };
      const start = checkpoint;
      await context.commitChunk(async () => ({ done: 0, total, checkpoint: start }));
    }

    /** Applies one row: its errors, and whether it changed anything or was skipped unchanged. */
    const importRow = async (
      tx: DatabaseAdapter,
      line: number,
      record: string[]
    ): Promise<RowResult> => {
      const recordRef = `row ${line}`;
      const key = record[keyIndex]?.trim() ?? '';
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
        unchanged: false
      });
      if (key === '') return failed('missing_identifier', 'The row has no identifier');

      const hash = rowHash(
        runHash,
        key,
        columns.map(column => record[column.index] ?? '')
      );
      let entityId = await tx.externalIdentifiers.findEntityId(
        workspaceId,
        payload.match.system,
        key
      );
      if (entityId !== null && !payload.reapply) {
        const last = await tx.importSources.getFingerprint(workspaceId, payload.source, key);
        if (last?.entity_id === entityId && last.hash === hash) {
          return { errors: [], changed: false, unchanged: true };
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
          message: `Import of ${file.name}`
        });
        return changeSet;
      };
      /** Runs work that rolls back alone, with the change set it opened, if it fails. */
      const inSavepoint = async <T>(work: (savepoint: DatabaseAdapter) => Promise<T>) => {
        const before = changeSet;
        try {
          return await tx.core.savepoint(work);
        } catch (error) {
          changeSet = before;
          throw error;
        }
      };

      let changed = false;
      if (entityId === null) {
        if (create === null) {
          return failed(
            'unknown_record',
            `No record has ${payload.match.system} identifier '${key}'`
          );
        }
        if (notCreatable !== null) return failed('create_failed', notCreatable);
        const entity = newRootEntity(workspaceId, create.entity_type_id, create.family_id, 'draft');
        try {
          await inSavepoint(async savepoint => {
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
          if (!(error instanceof DatabaseError)) throw error;
          return failed('create_failed', `The record could not be created: ${error.message}`);
        }
        entityId = entity.id;
        changed = true;
      }

      const target = entityId;
      const rights = await recordRights(tx, access, workspaceId, target, 'data.edit');
      const errors: JobRecordErrorInput[] = [];
      for (const column of columns) {
        const cell = record[column.index] ?? '';
        const write: WriteContext = {
          workspaceId,
          actor: userId,
          token: payload.token_id,
          job: context.runId,
          // Where the value was read, so it can be found again in the file
          rawRef: `${file.name}, ${recordRef}, column '${column.mapping.column.trim()}'`,
          lazyChangeSet
        };
        const valueError = (code: string, message: string) =>
          errors.push({ ...rowError(code, message), entity_id: target, field: column.field });
        const address = {
          entityId: target,
          attributeId: column.attribute.id,
          locale: column.locale,
          channel: column.channel,
          source: payload.source
        };
        const empty = cell.trim() === '';
        if (empty && !payload.clear_empty) continue;
        if (
          empty &&
          (await tx.values.getCandidate({
            workspace_id: workspaceId,
            entity_id: target,
            attribute_id: address.attributeId,
            locale: address.locale,
            channel: address.channel,
            source: address.source
          })) === null
        ) {
          continue;
        }
        if (!rights.value(column.locale, groups.get(column.attribute.id) ?? [])) {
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
                  await mapCell(savepoint, workspaceId, column.attribute, column.mapping, cell),
                  { skipUnchanged: true }
                );
            if (wrote) changed = true;
          });
        } catch (error) {
          if (error instanceof MappingError) valueError(error.code, error.message);
          else if (error instanceof OwnershipError) valueError('source_not_allowed', error.message);
          else if (isValueError(error)) valueError('invalid_value', (error as Error).message);
          else throw error;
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
      return { errors, changed, unchanged: false };
    };

    let rows: { line: number; record: string[] }[] = [];
    const commit = async () => {
      if (rows.length === 0) return;
      const chunk = rows;
      rows = [];
      await context.commitChunk(async tx => {
        const errors: JobRecordErrorInput[] = [];
        let changed = 0;
        let failed = 0;
        let unchanged = 0;
        for (const { line, record } of chunk) {
          if (isBlankRecord(record)) continue;
          const result = await importRow(tx, line, record);
          errors.push(...result.errors);
          if (result.changed) changed++;
          if (result.unchanged) unchanged++;
          if (result.errors.length > 0) failed++;
        }
        return {
          done: chunk.length,
          changed,
          failed,
          unchanged,
          errors,
          checkpoint: { row: (chunk.at(-1) as { line: number }).line } satisfies Checkpoint
        };
      });
    };

    for await (const row of dataRows(db, file.id)) {
      if (row.line <= checkpoint.row) continue;
      rows.push(row);
      if (rows.length >= IMPORT_CHUNK_ROWS) await commit();
    }
    await commit();
    return null;
  }
});
