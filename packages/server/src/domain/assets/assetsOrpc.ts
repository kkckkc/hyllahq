import { assetsContract } from '@hyllahq/api-types/assetsContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import type { AuthenticatedEvent } from '../../middleware/auth';
import type { FileStorage } from '../../storage/fileStorage';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import { cleanFileName } from './assetFileNames';
import { removeFiles, toAsset } from './assetService';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(assetsContract).$context<Context>().use(enforceAccess);

const NOT_FOUND = 'Asset not found';

export const createAssetsRouter = (storage: FileStorage) =>
  base.router({
    assets: {
      list: base.assets.list.handler(async ({ input, context }) => {
        await requireWorkspace(context.db, input.workspace);
        const { items, total } = await context.db.assets.listAssets({
          workspaceId: input.workspace,
          kind: input.kind,
          tags: input.tags,
          search: input.q?.trim(),
          sort: input.sort,
          limit: input.limit,
          offset: input.offset
        });
        return { items: items.map(toAsset), total };
      }),

      get: base.assets.get.handler(async ({ input, context }) => {
        await requireWorkspace(context.db, input.workspace);
        return toAsset(
          found(await context.db.assets.getAsset(input.workspace, input.id), NOT_FOUND)
        );
      }),

      update: base.assets.update.handler(async ({ input, context }) => {
        const { workspace, id } = input;
        await requireWorkspace(context.db, workspace);
        const name = input.name === undefined ? undefined : cleanFileName(input.name);
        await context.db.core.transaction(async tx => {
          const {
            created_by_name: _,
            usage_count: __,
            ...asset
          } = found(await tx.assets.getAsset(workspace, id), NOT_FOUND);
          await tx.assets.updateAsset({
            ...asset,
            name: name ?? asset.name,
            tags: input.tags === undefined ? asset.tags : [...new Set(input.tags)].sort(),
            updated_by: context.event.context.user.id,
            updated_at: new Date()
          });
        });
        return toAsset(found(await context.db.assets.getAsset(workspace, id), NOT_FOUND));
      }),

      delete: base.assets.delete.handler(async ({ input, context }) => {
        await requireWorkspace(context.db, input.workspace);
        const deleted = found(
          await context.db.core
            .transaction(tx => tx.assets.deleteAsset(input.workspace, input.id))
            .catch(error => {
              // An asset that is linked on a record stays until it is unlinked
              if (error instanceof DatabaseError && error.code === 'foreign') {
                throw new ORPCError('CONFLICT', {
                  message: 'The asset is still linked to records. Unlink it first'
                });
              }
              throw error;
            }),
          NOT_FOUND
        );
        await removeFiles(storage, input.workspace, deleted);
        return { deleted: true as const };
      }),

      tags: base.assets.tags.handler(async ({ input, context }) => {
        await requireWorkspace(context.db, input.workspace);
        return context.db.assets.listTags(input.workspace);
      })
    }
  });

export const createAssetsHandler = (db: DatabaseAdapter, storage: FileStorage) =>
  createOrpcHandler(createAssetsRouter(storage), event => ({
    db,
    event: event as AuthenticatedEvent
  }));
