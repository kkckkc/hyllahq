import { damContract } from '@hyllahq/api-types/damContract';
import { localesAnywhere } from '@hyllahq/api-types/permissions';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { listDams } from '../../plugins/extensions';
import {
  listExternalDams,
  type ExternalConnectorEnv
} from '../externalConnectors/externalConnector';
import type { FileStorage } from '../../storage/fileStorage';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { requireWorkspace } from '../../utils/orpcHelpers';
import { AssetUploadError } from './assetIngest';
import { toAssets } from './assetService';
import {
  connectedDam,
  type DamAccess,
  DamNotFound,
  DamUnavailable,
  linkDamAsset,
  searchDam
} from './damService';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(damContract).$context<Context>().use(enforceAccess);

const answering = async <T>(work: () => Promise<T>) => {
  try {
    return await work();
  } catch (error) {
    if (error instanceof DamNotFound) throw new ORPCError('NOT_FOUND', { message: error.message });
    if (error instanceof DamUnavailable) {
      throw new ORPCError('BAD_GATEWAY', { message: error.message });
    }
    if (error instanceof AssetUploadError) {
      throw new ORPCError('BAD_REQUEST', { message: error.message });
    }
    throw error;
  }
};

export const createDamRouter = (
  storage: FileStorage,
  maxBytes: number,
  external?: ExternalConnectorEnv
) => {
  const accessOf = (db: DatabaseAdapter): DamAccess => ({ db, external, maxFileBytes: maxBytes });
  return base.router({
    dams: {
      list: base.dams.list.handler(async ({ input, context }) => {
        await requireWorkspace(context.db, input.workspace);
        const own = listDams().map(({ code, item }) => ({
          code,
          label: item.label,
          preview: item.preview !== undefined
        }));
        return external === undefined
          ? own
          : [...own, ...(await listExternalDams(context.db, input.workspace))];
      }),

      search: base.dams.search.handler(async ({ input, context }) => {
        const { workspace, connector, q, cursor } = input;
        await requireWorkspace(context.db, workspace);
        return answering(async () =>
          searchDam(
            context.db,
            await connectedDam(accessOf(context.db), connector, workspace),
            workspace,
            { text: q?.trim() || undefined, cursor }
          )
        );
      }),

      link: base.dams.link.handler(async ({ input, context }) => {
        const { workspace, connector, external_id: externalId } = input;
        await requireWorkspace(context.db, workspace);
        const { id, reused } = await answering(() =>
          linkDamAsset({
            access: accessOf(context.db),
            db: context.db,
            storage,
            maxBytes,
            workspaceId: workspace,
            userId: context.event.context.user.id,
            connector,
            externalId
          })
        );
        const row = (await context.db.assets.getAsset(workspace, id))!;
        const asset = (
          await toAssets(
            context.db,
            workspace,
            [row],
            localesAnywhere(context.event.context.access!, 'data.view')
          )
        )[0]!;
        return { ...asset, reused };
      })
    }
  });
};

export const createDamHandler = (
  db: DatabaseAdapter,
  storage: FileStorage,
  maxBytes: number,
  external?: ExternalConnectorEnv
) =>
  createOrpcHandler(createDamRouter(storage, maxBytes, external), event => ({
    db,
    event: event as AuthenticatedEvent
  }));
