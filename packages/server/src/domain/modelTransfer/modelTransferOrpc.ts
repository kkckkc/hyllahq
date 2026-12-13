import { modelTransferContract } from '@hyllahq/api-types/modelTransferContract';
import { authorize } from '@hyllahq/api-types/permissions';
import { implement } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import type { FileStorage } from '../../storage/fileStorage';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { requireWorkspace } from '../../utils/orpcHelpers';
import { importModel } from './applyModel';
import { exportModel } from './exportModel';

type Context = { db: DatabaseAdapter; storage: FileStorage; event: AuthenticatedEvent };

const base = implement(modelTransferContract).$context<Context>().use(enforceAccess);

const router = base.router({
  modelTransfer: {
    export: base.modelTransfer.export.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const roles = authorize(context.event.context.access!, 'members.manage');
      // Read in one transaction, so that the document is of one moment
      return context.db.core.transaction(tx => exportModel(tx, input.workspace, { roles }));
    }),

    preview: base.modelTransfer.preview.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const { applied: _applied, ...report } = await importModel({ ...context, ...input });
      return report;
    }),

    apply: base.modelTransfer.apply.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const { discard_values, plan_hash, ...rest } = input;
      return importModel({
        ...context,
        ...rest,
        apply: { discardValues: discard_values, planHash: plan_hash }
      });
    })
  }
});

export const createModelTransferHandler = (db: DatabaseAdapter, storage: FileStorage) =>
  createOrpcHandler(router, event => ({
    db,
    storage,
    event: event as AuthenticatedEvent
  }));
