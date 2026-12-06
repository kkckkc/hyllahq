import { workspacesContract } from '@hyllahq/api-types/workspacesContract';
import { implement } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { createOrpcHandler } from '../../utils/orpcHandler';

const base = implement(workspacesContract).$context<{ db: DatabaseAdapter }>();

const router = base.router({
  workspaces: {
    list: base.workspaces.list.handler(async ({ context }) =>
      (await context.db.workspaces.listWorkspaces()).map(workspace => ({
        ...workspace,
        created_at: workspace.created_at.toISOString()
      }))
    )
  }
});

export const createWorkspaceHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, () => ({ db }));
