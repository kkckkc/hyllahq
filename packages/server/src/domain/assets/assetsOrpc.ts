import { assetsContract } from '@hyllahq/api-types/assetsContract';
import { addDays, dateOf } from '@hyllahq/api-types/assetRights';
import { ASSET_EXPIRY_WARNING_DAYS } from '@hyllahq/api-types/assetsContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import type { AuthenticatedEvent } from '../../middleware/auth';
import type { FileStorage } from '../../storage/fileStorage';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import { cleanFileName } from './assetFileNames';
import { removeLocaleFiles } from './assetLocaleFiles';
import { removeRenditionFiles } from './assetRenditionStore';
import { removeFiles, toAssets } from './assetService';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(assetsContract).$context<Context>().use(enforceAccess);

const NOT_FOUND = 'Asset not found';

/** A field that can be cleared: undefined keeps it, null or an empty text clears it. */
const nullable = (value: string | null | undefined, current: string | null) =>
  value === undefined ? current : value === '' ? null : value;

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
          missingAltLocale: input.missing_alt_locale,
          rights:
            input.rights === undefined
              ? undefined
              : {
                  filter: input.rights,
                  today: dateOf(new Date()),
                  warnUntil: addDays(dateOf(new Date()), ASSET_EXPIRY_WARNING_DAYS)
                },
          sort: input.sort,
          limit: input.limit,
          offset: input.offset
        });
        return {
          items: await toAssets(context.db, input.workspace, items),
          total
        };
      }),

      get: base.assets.get.handler(async ({ input, context }) => {
        await requireWorkspace(context.db, input.workspace);
        const row = found(await context.db.assets.getAsset(input.workspace, input.id), NOT_FOUND);
        return (await toAssets(context.db, input.workspace, [row]))[0]!;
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
            source: input.source ?? asset.source,
            licence: input.licence ?? asset.licence,
            licence_holder: nullable(input.licence_holder, asset.licence_holder),
            licence_note: nullable(input.licence_note, asset.licence_note),
            expires_at: nullable(input.expires_at, asset.expires_at),
            updated_by: context.event.context.user.id,
            updated_at: new Date()
          });
        });
        const row = found(await context.db.assets.getAsset(workspace, id), NOT_FOUND);
        return (await toAssets(context.db, workspace, [row]))[0]!;
      }),

      delete: base.assets.delete.handler(async ({ input, context }) => {
        await requireWorkspace(context.db, input.workspace);
        const localeFiles = await context.db.assets.listLocaleFiles(input.workspace, [input.id]);
        const renditions = await context.db.assetDelivery.listRenditions(input.workspace, {
          assetIds: [input.id]
        });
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
        await removeLocaleFiles(storage, input.workspace, localeFiles);
        await removeRenditionFiles(storage, input.workspace, renditions);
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
