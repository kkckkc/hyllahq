import {
  AI_CLASSIFY_JOB_TYPE,
  AI_EXTRACT_JOB_TYPE,
  AI_GENERATE_CONTENT_JOB_TYPE,
  AI_TAG_JOB_TYPE
} from '@hyllahq/api-types/aiContract';
import { withDefaults } from './columnKinds';
import { translatorFor } from '../../i18n/translator';
import { runLabel } from '../bulkActions/bulkLabel';
import { authorize, authorizeSomewhere } from '@hyllahq/api-types/permissions';
import {
  BULK_APPLY_JOB_TYPE,
  BULK_DECIDE_JOB_TYPE,
  BULK_UNDO_JOB_TYPE
} from '@hyllahq/api-types/bulkActionsContract';
import {
  ASSET_FETCH_JOB_TYPE,
  EXPORT_JOB_TYPE,
  IMPORT_JOB_TYPE,
  type ExportPayload,
  type ImportPayload,
  importSourceValueSource,
  type importSpecSchema,
  type TransferKind,
  type TransferRun,
  transfersContract
} from '@hyllahq/api-types/transfersContract';
import { type RecordFilter, searchableFilter } from '@hyllahq/api-types/recordFilter';
import { implement, ORPCError } from '@orpc/server';
import type { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import { type AuthenticatedEvent, tokenIdOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import type { JobFileDb } from '../jobFiles/db/jobFilesDatabase';
import type { JobRunDb } from '../jobs/db/jobsDatabase';
import { enqueueJob } from '../jobs/enqueueJob';
import { asksUnreadableLocale } from '../entities/searchReach';
import { filterProblems } from '../filters/filterProblems';
import { visibleView } from '../savedViews/visibleView';
import { formatCsvRecord, parseCsv, UTF8_BOM } from './csv';
import { PermanentJobError } from '../jobs/jobRetry';
import { isCategorizable } from '../categories/categorizable';
import { etimColumns } from './bmecatMapping';
import { scanBmecat } from './bmecatReader';
import { BROKEN_FILTER, createExportJob } from './exportJob';
import { createImportJob } from './importJob';
import { checkMapping, MappingProblem, mappingHash } from './importMapping';
import { toJsonLines } from './importRecords';
import { coversRun, reachAtStart, requiredReach, runCapability } from './runAuthority';
import { previewOf, readTable, readWorkbook, sheetRecords } from './uploadedTable';
import { createProblem, readFileBytes, storeFile } from './transferSupport';
import { toCsv, XLSX_CONTENT_TYPE } from './xlsx';

type ImportSpecInput = z.infer<typeof importSpecSchema>;

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(transfersContract).$context<Context>().use(enforceAccess);

const KIND_PREFIXES: TransferKind[] = ['import', 'export', 'bulk'];

export const kindOf = (run: JobRunDb): TransferKind | null => {
  if (run.job_type === IMPORT_JOB_TYPE || run.job_type === ASSET_FETCH_JOB_TYPE) return 'import';
  if (run.job_type === EXPORT_JOB_TYPE) return 'export';
  return run.job_type === BULK_APPLY_JOB_TYPE ||
    run.job_type === BULK_UNDO_JOB_TYPE ||
    run.job_type === BULK_DECIDE_JOB_TYPE ||
    run.job_type === AI_CLASSIFY_JOB_TYPE ||
    run.job_type === AI_GENERATE_CONTENT_JOB_TYPE ||
    run.job_type === AI_EXTRACT_JOB_TYPE ||
    run.job_type === AI_TAG_JOB_TYPE
    ? 'bulk'
    : null;
};

/** The run that undoes a bulk action, while it is kept. */
const undoOf = (db: DatabaseAdapter, run: JobRunDb) =>
  run.job_type === BULK_APPLY_JOB_TYPE
    ? db.jobs.getRunByDedupeKey(BULK_UNDO_JOB_TYPE, `undo:${run.id}`)
    : null;

/**
 * What the caller may do with a run. Looking into it and controlling it are for the user who
 * started it and those who manage the workspace. Its files and errors can hold any of the data it
 * reached, so the caller, whether a session or an API token, must also have all of that access:
 * to view it for the files and errors, and as the run uses it to stop or resume it.
 */
const authorityOver = (context: Context, run: JobRunDb) => {
  const { user, access } = context.event.context;
  const manager =
    access !== undefined && (run.created_by === user.id || authorize(access, 'members.manage'));
  if (!manager) return { manager, read: false, control: false };
  const reach = requiredReach(run.payload);
  return {
    manager,
    read: coversRun(access, reach, 'data.view'),
    // The routes that control runs take data.edit whatever the kind of run
    control:
      authorizeSomewhere(access, 'data.edit') &&
      coversRun(
        access,
        reach,
        run.job_type === BULK_DECIDE_JOB_TYPE
          ? 'data.approve'
          : runCapability(kindOf(run) as TransferKind)
      )
  };
};

const toRun = (
  context: Context,
  run: JobRunDb,
  file: JobFileDb | null,
  undo: JobRunDb | null
): TransferRun => {
  const { read, control } = authorityOver(context, run);
  const finished = run.status !== 'queued' && run.status !== 'running';
  const translator = translatorFor(context.event.context.user);
  return {
    id: run.id,
    kind: kindOf(run) as TransferKind,
    status: run.status,
    name:
      file?.name ??
      (run.job_type === ASSET_FETCH_JOB_TYPE
        ? translator.t('job.assetFetch', { file: String(run.payload['file_name']) })
        : kindOf(run) === 'bulk'
          ? runLabel(run, translator)
          : translator.t(kindOf(run) === 'export' ? 'job.export' : 'job.import')),
    created_by: run.created_by,
    created_at: run.created_at.toISOString(),
    started_at: run.started_at?.toISOString() ?? null,
    completed_at: run.completed_at?.toISOString() ?? null,
    attempt_count: run.attempt_count,
    progress: {
      total: run.progress_total,
      done: run.progress_done,
      changed: run.progress_changed,
      failed: run.progress_failed,
      unchanged: run.progress_unchanged,
      proposed: run.progress_proposed
    },
    error: run.error,
    file: file && { id: file.id, name: file.name, size: file.size },
    cancel_requested: run.cancel_requested_at !== null,
    can_manage: read,
    can_cancel:
      control &&
      (run.status === 'queued' || (run.status === 'running' && run.cancel_requested_at === null)),
    // Once a bulk action is being undone, applying the rest of it would mix the two
    can_resume: control && undo === null && (run.status === 'failed' || run.status === 'cancelled'),
    can_undo:
      control &&
      run.job_type === BULK_APPLY_JOB_TYPE &&
      undo === null &&
      finished &&
      run.progress_changed + run.progress_proposed > 0,
    undo_of: run.job_type === BULK_UNDO_JOB_TYPE ? String(run.payload['of']) : null,
    undo_run_id: undo?.id ?? null,
    decides_run: run.job_type === BULK_DECIDE_JOB_TYPE ? String(run.payload['of']) : null,
    ai_extraction: run.job_type === AI_EXTRACT_JOB_TYPE,
    ai_tagging: run.job_type === AI_TAG_JOB_TYPE,
    ai_classification: run.job_type === AI_CLASSIFY_JOB_TYPE,
    ai_content_generation: run.job_type === AI_GENERATE_CONTENT_JOB_TYPE
  };
};

/** The file a run imported or wrote; a bulk action has none. */
const fileOf = async (db: DatabaseAdapter, run: JobRunDb) => {
  const kind = kindOf(run);
  return kind === 'import' || kind === 'export' ? db.jobFiles.getRunFile(run.id, kind) : null;
};

export const describeRun = async (context: Context, run: JobRunDb) =>
  toRun(context, run, await fileOf(context.db, run), await undoOf(context.db, run));

/** A run of the workspace that is an import, export or bulk action; others are not found. */
const requireRun = async (context: Context, workspace: string, id: string) => {
  await requireWorkspace(context.db, workspace);
  const run = await context.db.jobs.getRun(id);
  if (run === null || run.workspace_id !== workspace || kindOf(run) === null) {
    throw new ORPCError('NOT_FOUND', { message: 'Run not found' });
  }
  return run;
};

export const requireRunAuthority = async (
  context: Context,
  workspace: string,
  id: string,
  to: 'read' | 'control'
) => {
  const run = await requireRun(context, workspace, id);
  const authority = authorityOver(context, run);
  if (!authority.manager) {
    throw new ORPCError('FORBIDDEN', {
      message: 'Only the user who started it or a workspace administrator can do this'
    });
  }
  if (!authority[to]) {
    throw new ORPCError('FORBIDDEN', {
      message: 'The run covers data outside your access'
    });
  }
  return run;
};

const badRequest = (message: string) => new ORPCError('BAD_REQUEST', { message });

/** The filter an export is limited by, with that of the view when one was chosen. */
const exportSelection = async (
  { db, event }: Context,
  workspace: string,
  {
    entity_type_id,
    record_filter,
    view_id
  }: {
    entity_type_id: string;
    record_filter?: RecordFilter | undefined;
    view_id?: string | undefined;
  }
): Promise<ExportPayload['selection']> => {
  found(await db.entities.getEntityType(workspace, entity_type_id), 'Entity type not found');
  if (view_id !== undefined && tokenIdOf(event) !== null) {
    throw badRequest('Saved views belong to people, so an API token cannot use them');
  }
  const asked =
    view_id === undefined
      ? record_filter
      : found(
          await visibleView(db, workspace, event.context.user.id, { entity_type_id, view_id }),
          'Saved view not found'
        ).record_filter;
  if (asked === undefined) throw badRequest('Give either record_filter or view_id');
  const selection = { entity_type_id, record_filter: searchableFilter(asked) };
  if (asksUnreadableLocale(event.context.access!, selection)) {
    throw new ORPCError('FORBIDDEN', { message: 'You do not have access to this locale' });
  }
  if ((await filterProblems(db, workspace, selection.record_filter)).length > 0) {
    throw badRequest(BROKEN_FILTER);
  }
  return selection;
};

/**
 * The mapping an import uses: that of the saved source it names, whose values are its own, or
 * the one it gives.
 */
const resolveMapping = async (
  context: Context,
  workspace: string,
  spec: Omit<ImportSpecInput, 'file_id' | 'reapply'>
): Promise<
  Pick<ImportPayload, 'source_id' | 'match' | 'columns' | 'create' | 'source' | 'clear_empty'>
> => {
  if (spec.source_id === undefined) {
    return {
      source_id: null,
      match: spec.match as ImportPayload['match'],
      columns: spec.columns as ImportPayload['columns'],
      create: null,
      source: spec.source ?? 'import',
      clear_empty: spec.clear_empty ?? false
    };
  }
  if (spec.match !== undefined || spec.columns !== undefined || spec.source !== undefined) {
    throw badRequest('Give either source_id or a mapping, not both');
  }
  const source = await context.db.importSources.getSource(workspace, spec.source_id);
  if (source === null) throw new ORPCError('NOT_FOUND', { message: 'Import source not found' });
  return {
    source_id: source.id,
    match: { column: source.match_column, system: source.match_system },
    columns: source.columns.map(withDefaults),
    create: source.create_spec,
    source: importSourceValueSource(source.code),
    clear_empty: spec.clear_empty ?? true
  };
};

type ResolvedMapping = Awaited<ReturnType<typeof resolveMapping>>;

/** Refuses a mapping the schema does not allow, or records the caller may not create. */
const checkImport = async (context: Context, workspace: string, mapping: ResolvedMapping) => {
  try {
    await checkMapping(context.db, workspace, mapping);
  } catch (error) {
    if (error instanceof MappingProblem) throw badRequest(error.message);
    throw error;
  }
  if (mapping.create !== null) {
    const problem = createProblem(context.event.context.access!, mapping.create.catalog_codes);
    if (problem !== null) throw new ORPCError('FORBIDDEN', { message: problem });
  }
};

export const createTransfersRouter = (db: DatabaseAdapter, maxFileBytes: number) => {
  const importJob = createImportJob(db);
  const exportJob = createExportJob(db);
  const transfers = base.transfers;

  return base.router({
    transfers: {
      files: {
        upload: transfers.files.upload.handler(async ({ input, context }) => {
          await requireWorkspace(context.db, input.workspace);
          if (input.file.size > maxFileBytes) {
            throw badRequest(`The file is larger than ${Math.floor(maxFileBytes / 1048576)} MB`);
          }
          const bytes = new Uint8Array(await input.file.arrayBuffer());
          const { records, headerAt, workbook } = await readTable(bytes);
          const preview = previewOf(records, headerAt);
          const isWorkbook = workbook !== null;

          const file = await context.db.core.transaction(tx =>
            storeFile(
              tx,
              {
                workspaceId: input.workspace,
                runId: null,
                kind: 'import',
                name: input.file.name || (isWorkbook ? 'import.xlsx' : 'import.csv')
              },
              isWorkbook ? XLSX_CONTENT_TYPE : 'text/csv',
              bytes,
              context.event.context.user.id
            )
          );
          return {
            id: file.id,
            name: file.name,
            size: file.size,
            ...preview,
            sheets: workbook?.sheets ?? null,
            sheet: workbook?.sheet ?? null,
            header_row: workbook?.header_row ?? null
          };
        }),

        preview: transfers.files.preview.handler(async ({ input, context }) => {
          await requireWorkspace(context.db, input.workspace);
          const file = await context.db.jobFiles.getFile(input.workspace, input.id);
          if (file === null || file.kind !== 'import' || file.run_id !== null) {
            throw new ORPCError('NOT_FOUND', { message: 'File not found' });
          }
          if (file.content_type !== XLSX_CONTENT_TYPE) {
            throw badRequest('Only an Excel workbook has sheets');
          }
          const opened = await readWorkbook(await readFileBytes(context.db, file.id));
          return {
            id: file.id,
            name: file.name,
            size: file.size,
            ...previewOf(
              sheetRecords(opened, input.sheet, input.header_row),
              `row ${input.header_row}`
            ),
            sheets: opened.sheets,
            sheet: input.sheet,
            header_row: input.header_row
          };
        })
      },

      imports: {
        start: transfers.imports.start.handler(async ({ input, context }) => {
          const { workspace, ...spec } = input;
          await requireWorkspace(context.db, workspace);
          const file = await context.db.jobFiles.getFile(workspace, spec.file_id);
          if (file === null || file.kind !== 'import') {
            throw new ORPCError('NOT_FOUND', { message: 'File not found' });
          }
          if (file.run_id !== null) throw badRequest('The file has already been imported');

          const mapping = await resolveMapping(context, workspace, spec);
          const original = await readFileBytes(context.db, file.id);
          // A workbook is imported as the CSV of the sheet chosen, read as a file of its own
          const workbookCsv =
            file.content_type === XLSX_CONTENT_TYPE
              ? await (async () => {
                  const opened = await readWorkbook(original);
                  const sheet = spec.sheet ?? opened.sheets[0] ?? '';
                  const records = sheetRecords(opened, sheet, spec.header_row ?? 1);
                  return { sheet, bytes: toCsv(records) };
                })()
              : null;
          const bytes = workbookCsv?.bytes ?? original;
          const [header = []] = parseCsv(new TextDecoder().decode(bytes.subarray(0, 65536)));
          const columns = header.map(column => column.trim());
          for (const column of [mapping.match.column, ...mapping.columns.map(c => c.column)]) {
            if (!columns.includes(column.trim())) throw badRequest(`No column '${column}'`);
          }
          await checkImport(context, workspace, mapping);

          const run = await context.db.core.transaction(async tx => {
            const imported =
              workbookCsv === null
                ? file
                : await storeFile(
                    tx,
                    {
                      workspaceId: workspace,
                      runId: null,
                      kind: 'import',
                      name: `${file.name} – ${workbookCsv.sheet}`
                    },
                    'text/csv',
                    workbookCsv.bytes,
                    context.event.context.user.id
                  );
            const payload: ImportPayload = {
              ...mapping,
              file_id: imported.id,
              format: 'csv',
              reapply: spec.reapply ?? false,
              mapping_hash: mappingHash(mapping),
              reach: reachAtStart(context.event.context.access!, 'import'),
              token_grant: null,
              token_id: tokenIdOf(context.event)
            };
            const queued = await enqueueJob(tx, importJob, payload, {
              workspaceId: workspace,
              createdBy: context.event.context.user.id
            });
            if (!(await tx.jobFiles.attachToRun(imported.id, queued.id))) {
              throw badRequest('The file has already been imported');
            }
            return queued;
          });
          return describeRun(context, run);
        }),

        bmecat: transfers.imports.bmecat.handler(async ({ input, context }) => {
          const { workspace, file } = input;
          await requireWorkspace(context.db, workspace);
          if (file.size > maxFileBytes) {
            throw badRequest(`The file is larger than ${Math.floor(maxFileBytes / 1048576)} MB`);
          }
          const bytes = new Uint8Array(await file.arrayBuffer());
          const resolved = await resolveMapping(context, workspace, { source_id: input.source_id });
          let scan: Awaited<ReturnType<typeof scanBmecat>>;
          try {
            scan = await scanBmecat(
              (async function* () {
                yield bytes;
              })()
            );
          } catch (error) {
            if (error instanceof PermanentJobError) throw badRequest(error.message);
            throw error;
          }
          if (scan.articles === 0) throw badRequest('The file holds no BMEcat articles');
          if (!scan.fields.includes(resolved.match.column)) {
            throw badRequest(`The articles have no field '${resolved.match.column}'`);
          }
          const added = etimColumns(
            scan.fields,
            resolved.columns,
            await context.db.attributes.listAttributes(workspace, false),
            resolved.create &&
              !(await isCategorizable(context.db, workspace, resolved.create.entity_type_id))
              ? []
              : await context.db.categories.listTrees(workspace)
          );
          const mapping = { ...resolved, columns: [...resolved.columns, ...added.columns] };
          for (const column of mapping.columns) {
            if (!scan.fields.includes(column.column)) {
              throw badRequest(`The articles have no field '${column.column}'`);
            }
          }
          await checkImport(context, workspace, mapping);

          const run = await context.db.core.transaction(async tx => {
            const stored = await storeFile(
              tx,
              {
                workspaceId: workspace,
                runId: null,
                kind: 'import',
                name: file.name || 'catalog.xml'
              },
              'application/xml',
              bytes,
              context.event.context.user.id
            );
            const payload: ImportPayload = {
              ...mapping,
              file_id: stored.id,
              format: 'bmecat',
              reapply: input.reapply ?? false,
              mapping_hash: mappingHash(mapping),
              reach: reachAtStart(context.event.context.access!, 'import'),
              token_grant: null,
              token_id: tokenIdOf(context.event)
            };
            const queued = await enqueueJob(tx, importJob, payload, {
              workspaceId: workspace,
              createdBy: context.event.context.user.id
            });
            await tx.jobFiles.attachToRun(stored.id, queued.id);
            return queued;
          });
          return {
            run: await describeRun(context, run),
            articles: scan.articles,
            etim_classes: scan.classes,
            skipped_features: added.skipped
          };
        }),

        push: transfers.imports.push.handler(async ({ input, context }) => {
          const { workspace, id, records, reapply } = input;
          await requireWorkspace(context.db, workspace);
          const mapping = await resolveMapping(context, workspace, {
            source_id: id
          });
          await checkImport(context, workspace, mapping);
          const bytes = new TextEncoder().encode(toJsonLines(records));
          if (bytes.byteLength > maxFileBytes) {
            throw badRequest(
              `The records are larger than ${Math.floor(maxFileBytes / 1048576)} MB; push fewer at a time`
            );
          }
          const payload: Omit<ImportPayload, 'file_id'> = {
            ...mapping,
            format: 'json',
            reapply,
            mapping_hash: mappingHash(mapping),
            reach: reachAtStart(context.event.context.access!, 'import'),
            token_grant: null,
            token_id: tokenIdOf(context.event)
          };
          const code = mapping.source.slice(mapping.source.indexOf(':') + 1);
          const user = context.event.context.user.id;

          const run = await context.db.core.transaction(async tx => {
            const file = await storeFile(
              tx,
              {
                workspaceId: workspace,
                runId: null,
                kind: 'import',
                name: `${code}-${new Date().toISOString().replaceAll(':', '-')}.json`
              },
              'application/x-ndjson',
              bytes,
              user
            );
            const queued = await enqueueJob(
              tx,
              importJob,
              { ...payload, file_id: file.id },
              { workspaceId: workspace, createdBy: user }
            );
            await tx.jobFiles.attachToRun(file.id, queued.id);
            return queued;
          });
          return describeRun(context, run);
        })
      },

      exports: {
        start: transfers.exports.start.handler(async ({ input, context }) => {
          const { workspace, selection, ...spec } = input;
          await requireWorkspace(context.db, workspace);
          for (const id of spec.attribute_ids) {
            if ((await context.db.attributes.getAttribute(workspace, id)) === null) {
              throw badRequest(`Attribute ${id} not found`);
            }
          }
          const run = await enqueueJob(
            context.db,
            exportJob,
            {
              ...spec,
              ...(selection === undefined
                ? {}
                : { selection: await exportSelection(context, workspace, selection) }),
              reach: reachAtStart(context.event.context.access!, 'export'),
              token_grant: null
            },
            {
              workspaceId: workspace,
              createdBy: context.event.context.user.id
            }
          );
          return describeRun(context, run);
        })
      },

      runs: {
        list: transfers.runs.list.handler(async ({ input, context }) => {
          await requireWorkspace(context.db, input.workspace);
          const { items, total } = await context.db.jobs.listRuns({
            workspaceId: input.workspace,
            jobTypePrefixes: (input.kind === undefined ? KIND_PREFIXES : [input.kind]).map(
              kind => `${kind}.`
            ),
            status: input.status,
            limit: input.limit,
            offset: input.offset
          });
          return {
            items: await Promise.all(items.map(run => describeRun(context, run))),
            total
          };
        }),

        get: transfers.runs.get.handler(async ({ input, context }) =>
          describeRun(context, await requireRun(context, input.workspace, input.id))
        ),

        errors: transfers.runs.errors.handler(async ({ input, context }) => {
          const run = await requireRunAuthority(context, input.workspace, input.id, 'read');
          const rows = await context.db.jobs.listRecordErrors(run.id, input.after, input.limit + 1);
          const items = rows
            .slice(0, input.limit)
            .map(({ run_id: _, created_at: __, ...error }) => error);
          return {
            items,
            next: rows.length > input.limit ? (items.at(-1)?.seq ?? null) : null
          };
        }),

        errorReport: transfers.runs.errorReport.handler(async ({ input, context }) => {
          const run = await requireRunAuthority(context, input.workspace, input.id, 'read');
          let text =
            UTF8_BOM + formatCsvRecord(['row', 'identifier', 'entity', 'field', 'code', 'message']);
          for (let after = 0; ; ) {
            const page = await context.db.jobs.listRecordErrors(run.id, after, 1000);
            for (const error of page) {
              text += formatCsvRecord([
                error.record_ref,
                error.record_key ?? '',
                error.entity_id ?? '',
                error.field ?? '',
                error.code,
                error.message
              ]);
            }
            if (page.length < 1000) break;
            after = (page.at(-1) as { seq: number }).seq;
          }
          return new File([text], `errors-${run.id}.csv`, {
            type: 'text/csv'
          });
        }),

        download: transfers.runs.download.handler(async ({ input, context }) => {
          const run = await requireRunAuthority(context, input.workspace, input.id, 'read');
          const file = found(await fileOf(context.db, run), 'The run has no file');
          return new File([await readFileBytes(context.db, file.id)], file.name, {
            type: file.content_type
          });
        }),

        cancel: transfers.runs.cancel.handler(async ({ input, context }) => {
          const run = await requireRunAuthority(context, input.workspace, input.id, 'control');
          const cancelled = await context.db.core.transaction(tx =>
            tx.jobs.requestCancel(run.id, new Date())
          );
          if (!cancelled)
            throw new ORPCError('CONFLICT', {
              message: 'The run has finished'
            });
          return describeRun(context, found(await context.db.jobs.getRun(run.id), 'Run not found'));
        }),

        resume: transfers.runs.resume.handler(async ({ input, context }) => {
          const run = await requireRunAuthority(context, input.workspace, input.id, 'control');
          const resumed = await context.db.core.transaction(async tx => {
            if (run.job_type === BULK_APPLY_JOB_TYPE) {
              // Undo holds this same lock while checking and enqueueing its job.
              const current = await tx.jobs.getRunForUpdate(run.id);
              if (current === null) return false;
              if ((await undoOf(tx, current)) !== null) {
                throw new ORPCError('CONFLICT', {
                  message: 'The action has been undone'
                });
              }
            }
            return tx.jobs.resumeRun(run.id, new Date());
          });
          if (!resumed) {
            throw new ORPCError('CONFLICT', {
              message: 'Only failed or cancelled runs can be resumed'
            });
          }
          return describeRun(context, found(await context.db.jobs.getRun(run.id), 'Run not found'));
        })
      }
    }
  });
};

export const createTransfersHandler = (db: DatabaseAdapter, maxFileBytes: number) =>
  createOrpcHandler(createTransfersRouter(db, maxFileBytes), event => ({
    db,
    event: event as AuthenticatedEvent
  }));
