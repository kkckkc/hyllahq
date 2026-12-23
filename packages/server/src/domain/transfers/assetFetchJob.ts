import type { AssetFetchPayload } from '@hyllahq/api-types/transfersContract';
import type { AssetConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import type { FileStorage } from '../../storage/fileStorage';
import { FetchError, fetchFile } from '../../utils/safeFetch';
import { cleanFileName, fileNameFromDisposition } from '../assets/assetFileNames';
import { AssetUploadError } from '../assets/assetIngest';
import { LinkConflict, LinkRefused, linkIfAbsent } from '../assets/assetLinkService';
import { ingestAsset } from '../assets/assetService';
import { refreshCompletenessBelow } from '../completeness/completenessService';
import { rolesOfEntity } from '../entities/typeAssetRoles';
import { type ChangeSetHandle, openChangeSet } from '../history/historyService';
import type { JobRecordErrorInput } from '../jobs/db/jobsDatabase';
import type { JobDefinition } from '../jobs/jobDefinition';
import { PermanentJobError } from '../jobs/jobRetry';
import { assetFetchDefinition } from './assetFetchDefinition';
import { type AssetColumn, isAssetColumn } from './columnKinds';
import { cellItems, MappingError } from './importMapping';
import { type InputRecord, openRecords } from './importRecords';
import { recordRights, runAccess } from './transferSupport';

/** Records whose files are fetched before they are linked in one transaction. */
const CHUNK_ROWS = 10;
const CONCURRENT_FETCHES = 4;
const MAX_URL_IN_MESSAGE = 200;

type Fetched = { assetId: string } | { code: string; message: string };

type Request = { column: AssetColumn; url: string };

type PlannedRow = {
  input: InputRecord;
  entityId: string;
  requests: Request[];
  errors: JobRecordErrorInput[];
};

/** The name of the file at a URL, when the server gives none. */
const nameOfUrl = (url: URL) => {
  const last = url.pathname.split('/').at(-1) ?? '';
  try {
    return cleanFileName(decodeURIComponent(last));
  } catch {
    return cleanFileName(last);
  }
};

/** Calls `work` on every item, at most `limit` at a time. */
const inParallel = async <T>(items: readonly T[], limit: number, work: (item: T) => unknown) => {
  const queue = items.values();
  await Promise.all(
    Array.from({ length: limit }, async () => {
      for (const item of queue) await work(item);
    })
  );
};

/**
 * Fetches the files the asset columns of an import name by URL and links them on the records of
 * their rows, in the order given. A file the library has already is linked as it is. A URL that
 * fails is reported with its row and the rest are still fetched. Rows without a record are left to
 * the import, which reported them. The run acts with the rights of the user who started the import.
 */
export const createAssetFetchJob = (
  db: DatabaseAdapter,
  storage: FileStorage,
  config: AssetConfig
): JobDefinition<AssetFetchPayload> => ({
  ...assetFetchDefinition,
  handler: async context => {
    const { payload, signal } = context;
    const { workspaceId, userId, access } = await runAccess(
      db,
      context.workspaceId,
      context.createdBy,
      payload
    );
    const file = await db.jobFiles.getFile(workspaceId, payload.file_id);
    if (file === null) throw new PermanentJobError('The imported file is gone');

    const columns = payload.columns.filter(isAssetColumn);
    const readRecords = await openRecords(
      db,
      file.id,
      payload.format,
      payload.match.column,
      columns.map(column => column.column)
    );

    let checkpoint = (context.checkpoint as { row: number } | null) ?? null;
    if (checkpoint === null) {
      let total = 0;
      for await (const _ of readRecords()) total++;
      checkpoint = { row: 0 };
      const start = checkpoint;
      await context.commitChunk(async () => ({ done: 0, total, checkpoint: start }));
    }

    /** By URL, so that a file many records share is fetched once. */
    const fetched = new Map<string, Fetched>();

    const fetchAsset = async (url: string): Promise<Fetched> => {
      try {
        const response = await fetchFile(url, {
          allowPrivateNetworks: config.fetchAllowPrivateNetworks,
          timeoutMs: config.fetchTimeoutMs,
          signal
        });
        const { asset } = await ingestAsset(
          {
            db,
            storage,
            maxBytes: config.maxFileBytes,
            workspaceId,
            userId,
            name: fileNameFromDisposition(response.disposition) ?? nameOfUrl(response.url),
            body: response.body,
            altLocales: 'all'
          },
          { reuseExact: true }
        );
        return { assetId: asset.id };
      } catch (error) {
        // A run that is stopping has not failed to fetch
        signal.throwIfAborted();
        if (error instanceof FetchError) {
          return { code: 'asset_fetch_failed', message: error.message };
        }
        if (error instanceof AssetUploadError) {
          return { code: 'asset_rejected', message: error.message };
        }
        throw error;
      }
    };

    const rowError = (
      input: InputRecord,
      entityId: string,
      column: AssetColumn,
      code: string,
      message: string
    ): JobRecordErrorInput => ({
      record_ref: input.ref,
      record_key: input.key,
      entity_id: entityId,
      field: column.column,
      code,
      message
    });

    /** The codes of the roles that a record accepts. */
    const acceptedRoles = async (entityId: string) =>
      new Set((await rolesOfEntity(db, workspaceId, entityId)).map(role => role.code));

    /** What a row asks for; null when it asks for nothing. */
    const plan = async (input: InputRecord): Promise<PlannedRow | null> => {
      if (input.blank || input.key === '') return null;
      const entityId = await db.externalIdentifiers.findEntityId(
        workspaceId,
        payload.match.system,
        input.key
      );
      if (entityId === null) return null;
      const row: PlannedRow = { input, entityId, requests: [], errors: [] };
      for (const [index, column] of columns.entries()) {
        try {
          const urls = cellItems(input.cells[index] ?? { kind: 'absent' });
          row.requests.push(...urls.map(url => ({ column, url })));
        } catch (error) {
          if (!(error instanceof MappingError)) throw error;
          row.errors.push(rowError(input, entityId, column, error.code, error.message));
        }
      }
      if (row.requests.length === 0 && row.errors.length === 0) return null;
      const rights = await recordRights(db, access, workspaceId, entityId, 'data.edit');
      if (!rights.record) {
        // Nothing is fetched for a record that may not be changed
        row.errors = columns
          .slice(0, 1)
          .map(column =>
            access.proposals?.all
              ? rowError(
                  input,
                  entityId,
                  column,
                  'must_propose',
                  'Your changes must be proposed for review, which an import does for values'
                )
              : rowError(
                  input,
                  entityId,
                  column,
                  'forbidden',
                  'You do not have access to this record'
                )
          );
        row.requests = [];
        return row;
      }
      // Nor for a role that records of the type do not accept
      const accepted = await acceptedRoles(entityId);
      const refused = new Set(
        row.requests.map(({ column }) => column).filter(({ role_code }) => !accepted.has(role_code))
      );
      row.requests = row.requests.filter(({ column }) => !refused.has(column));
      row.errors.push(
        ...[...refused].map(column =>
          rowError(
            input,
            entityId,
            column,
            'asset_link_failed',
            `Records of this type do not take assets in the role '${column.role_code}'`
          )
        )
      );
      return row;
    };

    /** Links what was fetched for a row, as one version of its record. */
    const link = async (tx: DatabaseAdapter, row: PlannedRow) => {
      let changeSet: ChangeSetHandle | undefined;
      let changed = false;
      const { input, entityId } = row;
      const errors = [...row.errors];
      /** Roles with one link per level that a URL of this row has taken. */
      const taken = new Set<string>();
      for (const { column, url } of row.requests) {
        const failed = (code: string, message: string) => {
          const shown =
            url.length > MAX_URL_IN_MESSAGE ? `${url.slice(0, MAX_URL_IN_MESSAGE)}…` : url;
          errors.push(rowError(input, entityId, column, code, `${shown}: ${message}`));
        };
        const result = fetched.get(url) as Fetched;
        if (!('assetId' in result)) {
          failed(result.code, result.message);
          continue;
        }
        if (taken.has(column.role_code)) {
          failed('asset_link_failed', `The role '${column.role_code}' takes one file per record`);
          continue;
        }
        const before = changeSet;
        try {
          const status = await tx.core.savepoint(savepoint =>
            linkIfAbsent(
              savepoint,
              { workspaceId, entityId, assetId: result.assetId, roleCode: column.role_code },
              async () => {
                changeSet ??= await openChangeSet(savepoint, {
                  workspaceId,
                  actor: userId,
                  token: payload.token_id,
                  job: context.runId,
                  source: payload.source,
                  message: `Import of ${file.name}`
                });
                return { workspaceId, actor: userId, changeSet };
              }
            )
          );
          if (status === 'linked') changed = true;
          const role = await tx.assetLinks.getRole(workspaceId, column.role_code);
          if (role?.single) taken.add(role.code);
        } catch (error) {
          changeSet = before;
          if (
            !(
              error instanceof LinkRefused ||
              error instanceof LinkConflict ||
              error instanceof DatabaseError
            )
          ) {
            throw error;
          }
          failed('asset_link_failed', error.message);
        }
      }
      return { errors, changed };
    };

    const commit = async (rows: readonly InputRecord[]) => {
      signal.throwIfAborted();
      const planned: PlannedRow[] = [];
      for (const input of rows) {
        const row = await plan(input);
        if (row !== null) planned.push(row);
      }
      const urls = [...new Set(planned.flatMap(row => row.requests.map(request => request.url)))];
      await inParallel(
        urls.filter(url => !fetched.has(url)),
        CONCURRENT_FETCHES,
        async url => fetched.set(url, await fetchAsset(url))
      );
      await context.commitChunk(async tx => {
        const errors: JobRecordErrorInput[] = [];
        const linked: string[] = [];
        let failed = 0;
        for (const row of planned) {
          const result = await link(tx, row);
          errors.push(...result.errors);
          if (result.changed) linked.push(row.entityId);
          if (result.errors.length > 0) failed++;
        }
        if (linked.length > 0) await refreshCompletenessBelow(tx, workspaceId, linked);
        return {
          done: rows.length,
          changed: linked.length,
          failed,
          unchanged: planned.length - linked.length - failed,
          errors,
          checkpoint: { row: (rows.at(-1) as InputRecord).position }
        };
      });
    };

    let rows: InputRecord[] = [];
    for await (const record of readRecords()) {
      if (record.position <= checkpoint.row) continue;
      rows.push(record);
      if (rows.length >= CHUNK_ROWS) {
        await commit(rows);
        rows = [];
      }
    }
    if (rows.length > 0) await commit(rows);
    return null;
  }
});
