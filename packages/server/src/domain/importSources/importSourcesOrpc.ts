import { randomUUID } from 'node:crypto';
import { type ImportSource, importSourcesContract } from '@hyllahq/api-types/importSourcesContract';
import { importSourceValueSource } from '@hyllahq/api-types/transfersContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import { type AuthenticatedEvent, auditContextOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import { recordAudit } from '../audit/auditService';
import { checkMapping, MappingProblem } from '../transfers/importMapping';
import type { ImportSourceDb } from './db/importSourcesDatabase';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(importSourcesContract).$context<Context>().use(enforceAccess);

const auditContext = (context: Context, workspaceId: string) =>
  auditContextOf(context.event, workspaceId);

const toApi = (source: ImportSourceDb): ImportSource => ({
  id: source.id,
  code: source.code,
  name: source.name,
  match: { column: source.match_column, system: source.match_system },
  columns: source.columns.map(column => ({
    ...column,
    locale: column.locale ?? '*',
    channel: column.channel ?? '*'
  })),
  create: source.create_spec,
  created_at: source.created_at.toISOString(),
  updated_at: source.updated_at.toISOString()
});

/** What is logged of a source: its definition. */
const sourceState = (source: ImportSourceDb | undefined) =>
  source && {
    code: source.code,
    name: source.name,
    match: { column: source.match_column, system: source.match_system },
    columns: source.columns,
    create: source.create_spec
  };

const requireValid = async (
  db: DatabaseAdapter,
  workspace: string,
  definition: Pick<ImportSource, 'match' | 'columns' | 'create'>
) => {
  try {
    await checkMapping(db, workspace, definition);
  } catch (error) {
    if (error instanceof MappingProblem) {
      throw new ORPCError('BAD_REQUEST', { message: error.message });
    }
    throw error;
  }
};

const sources = base.importSources;

const router = base.router({
  importSources: {
    list: sources.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return (await context.db.importSources.listSources(input.workspace)).map(toApi);
    }),

    get: sources.get.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return toApi(
        found(
          await context.db.importSources.getSource(input.workspace, input.id),
          'Import source not found'
        )
      );
    }),

    create: sources.create.handler(async ({ input, context }) => {
      const { workspace, ...definition } = input;
      await requireWorkspace(context.db, workspace);
      await requireValid(context.db, workspace, definition);
      const now = new Date();
      const source: ImportSourceDb = {
        id: randomUUID(),
        workspace_id: workspace,
        code: definition.code,
        name: definition.name,
        match_column: definition.match.column,
        match_system: definition.match.system,
        columns: definition.columns,
        create_spec: definition.create,
        created_at: now,
        updated_at: now
      };
      try {
        await context.db.core.transaction(async tx => {
          await tx.importSources.createSource(source);
          await recordAudit(tx, auditContext(context, workspace), [
            {
              kind: 'import_source',
              targetId: source.id,
              label: source.name,
              action: 'create',
              new: sourceState(source)
            }
          ]);
        });
      } catch (error) {
        if (error instanceof DatabaseError && error.code === 'unique') {
          throw new ORPCError('CONFLICT', {
            message: `An import source with code ${source.code} already exists`
          });
        }
        throw error;
      }
      return toApi(source);
    }),

    update: sources.update.handler(async ({ input, context }) => {
      const { workspace, id, ...definition } = input;
      await requireWorkspace(context.db, workspace);
      const before = found(
        await context.db.importSources.getSource(workspace, id),
        'Import source not found'
      );
      await requireValid(context.db, workspace, definition);
      const updated: ImportSourceDb = {
        ...before,
        name: definition.name,
        match_column: definition.match.column,
        match_system: definition.match.system,
        columns: definition.columns,
        create_spec: definition.create,
        updated_at: new Date()
      };
      await context.db.core.transaction(async tx => {
        await tx.importSources.updateSource(updated);
        await recordAudit(tx, auditContext(context, workspace), [
          {
            kind: 'import_source',
            targetId: id,
            label: updated.name,
            action: 'update',
            old: sourceState(before),
            new: sourceState(updated)
          }
        ]);
      });
      return toApi(updated);
    }),

    delete: sources.delete.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const before = found(
        await context.db.importSources.getSource(input.workspace, input.id),
        'Import source not found'
      );
      await context.db.core.transaction(async tx => {
        await tx.importSources.deleteSource(input.workspace, before.id);
        // The values stay as the source wrote them; a source made again applies every row
        await tx.importSources.deleteFingerprints(
          input.workspace,
          importSourceValueSource(before.code)
        );
        await recordAudit(tx, auditContext(context, input.workspace), [
          {
            kind: 'import_source',
            targetId: before.id,
            label: before.name,
            action: 'delete',
            old: sourceState(before)
          }
        ]);
      });
      return { ok: true };
    })
  }
});

/** For importing a model, which makes the same changes as these procedures. */
export { router as importSourcesRouter };

export const createImportSourcesHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({
    db,
    event: event as AuthenticatedEvent
  }));
