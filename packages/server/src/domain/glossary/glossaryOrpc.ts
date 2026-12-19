import { glossaryContract } from '@hyllahq/api-types/glossaryContract';
import { implement } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { type AuthenticatedEvent, auditContextOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { requireWorkspace } from '../../utils/orpcHelpers';
import { deleteTerm, exportGlossary, importGlossary, saveTerm, toApiTerm } from './glossaryService';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(glossaryContract).$context<Context>().use(enforceAccess);

const router = base.router({
  glossary: {
    list: base.glossary.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return (await context.db.glossary.listTerms(input.workspace)).map(toApiTerm);
    }),

    create: base.glossary.create.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const { workspace, ...term } = input;
      return saveTerm(context.db, auditContextOf(context.event, workspace), term);
    }),

    update: base.glossary.update.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const { workspace, ...term } = input;
      return saveTerm(context.db, auditContextOf(context.event, workspace), term);
    }),

    delete: base.glossary.delete.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return deleteTerm(context.db, auditContextOf(context.event, input.workspace), input.id);
    }),

    import: base.glossary.import.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return importGlossary(context.db, auditContextOf(context.event, input.workspace), input.csv);
    }),

    export: base.glossary.export.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return exportGlossary(context.db, input.workspace);
    })
  }
});

export const createGlossaryHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({ db, event: event as AuthenticatedEvent }));
