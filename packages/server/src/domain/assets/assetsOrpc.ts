import { deleteStoredFiles } from './retiredFiles';
import { channelsThatKeep, renditionsWithFiles } from './retiredRenditions';
import type { AssetRenditionDb } from './db/assetDeliveryDatabase';
import { assetsContract } from '@hyllahq/api-types/assetsContract';
import { addDays, dateOf } from '@hyllahq/api-types/assetRights';
import { ASSET_EXPIRY_WARNING_DAYS } from '@hyllahq/api-types/assetsContract';
import { localesAnywhere, scopeOf } from '@hyllahq/api-types/permissions';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import type { AuthenticatedEvent } from '../../middleware/auth';
import type { FileStorage } from '../../storage/fileStorage';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import { refreshCompletenessBelow } from '../completeness/completenessService';
import { openChangeSet } from '../history/historyService';
import { isViewable, requireRecordRight } from '../workspace/recordAccess';
import { recordLinkChange } from './assetLinkHistory';
import { cleanFileName } from './assetFileNames';
import { removeLocaleFiles, removeReplacedLocaleFiles } from './assetLocaleFiles';
import { removeRenditionFiles } from './assetRenditionStore';
import {
  LinkedAssetConflict,
  removeFiles,
  removeReplacedFile,
  setDefaultAlt,
  toAssets,
  writeDefaultAlt
} from './assetService';
import { type AssetLocaleFileDb, assetOf } from './db/assetsDatabase';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(assetsContract).$context<Context>().use(enforceAccess);

const NOT_FOUND = 'Asset not found';

/** The locales a reader of the library sees default alt text in: those of any record they can read. */
const readableAlt = (context: Context) =>
  localesAnywhere(context.event.context.access!, 'data.view');

/** A field that can be cleared: undefined keeps it, null or an empty text clears it. */
const nullable = (value: string | null | undefined, current: string | null) =>
  value === undefined ? current : value === '' ? null : value;

export const createAssetsRouter = (storage: FileStorage) =>
  base.router({
    assets: {
      list: base.assets.list.handler(async ({ input, context }) => {
        await requireWorkspace(context.db, input.workspace);
        const access = context.event.context.access!;
        const locale = input.missing_alt_locale;
        const catalogs =
          locale === undefined
            ? 'all'
            : scopeOf(
                {
                  ...access,
                  grants: access.grants.filter(
                    grant =>
                      grant.scope?.locales === undefined || grant.scope.locales.includes(locale)
                  )
                },
                'data.view'
              );
        const [{ items, total }, counts] = await Promise.all([
          context.db.assets.listAssets({
            workspaceId: input.workspace,
            kind: input.kind,
            tags: input.tags,
            search: input.q?.trim(),
            missingAltLocale: locale,
            missingAltCatalogs: catalogs === 'all' ? undefined : catalogs,
            rights:
              input.rights === undefined
                ? undefined
                : {
                    filter: input.rights,
                    today: dateOf(new Date()),
                    warnUntil: addDays(dateOf(new Date()), ASSET_EXPIRY_WARNING_DAYS)
                  },
            unused: input.usage === 'unused',
            possibleDuplicates: input.duplicates === 'possible',
            sort: input.sort,
            limit: input.limit,
            offset: input.offset
          }),
          context.db.assets.countAssets(input.workspace)
        ]);
        return {
          items: await toAssets(context.db, input.workspace, items, readableAlt(context)),
          total,
          counts: {
            unused: counts.unused,
            possible_duplicates: counts.possibleDuplicates
          }
        };
      }),

      get: base.assets.get.handler(async ({ input, context }) => {
        await requireWorkspace(context.db, input.workspace);
        const row = found(await context.db.assets.getAsset(input.workspace, input.id), NOT_FOUND);
        return (await toAssets(context.db, input.workspace, [row], readableAlt(context)))[0]!;
      }),

      update: base.assets.update.handler(async ({ input, context }) => {
        const { workspace, id } = input;
        await requireWorkspace(context.db, workspace);
        const name = input.name === undefined ? undefined : cleanFileName(input.name);
        await context.db.core.transaction(async tx => {
          const current = found(await tx.assets.getAsset(workspace, id), NOT_FOUND);
          // Tags are kept here; the rest of a linked asset follows its DAM
          const followed = [
            [name, current.name],
            [input.source, current.source],
            [input.licence, current.licence],
            [nullable(input.licence_holder, current.licence_holder), current.licence_holder],
            [nullable(input.licence_note, current.licence_note), current.licence_note],
            [nullable(input.expires_at, current.expires_at), current.expires_at]
          ];
          if (
            current.dam !== null &&
            followed.some(([given, held]) => given !== undefined && given !== held)
          ) {
            throw new ORPCError('CONFLICT', { message: new LinkedAssetConflict().message });
          }
          const asset = assetOf(current);
          const expiresAt = nullable(input.expires_at, asset.expires_at);
          await tx.assets.updateAsset({
            ...asset,
            name: name ?? asset.name,
            tags: input.tags === undefined ? asset.tags : [...new Set(input.tags)].sort(),
            source: input.source ?? asset.source,
            licence: input.licence ?? asset.licence,
            licence_holder: nullable(input.licence_holder, asset.licence_holder),
            licence_note: nullable(input.licence_note, asset.licence_note),
            expires_at: expiresAt,
            updated_by: context.event.context.user.id,
            updated_at: new Date()
          });
          // An expired asset is not delivered, which the rules of a channel see
          if (expiresAt !== asset.expires_at) {
            const links = await tx.assetLinks.listLinksOfAsset(workspace, id);
            await refreshCompletenessBelow(
              tx,
              workspace,
              links.map(link => link.entity_id)
            );
          }
        });
        const row = found(await context.db.assets.getAsset(workspace, id), NOT_FOUND);
        return (await toAssets(context.db, workspace, [row], readableAlt(context)))[0]!;
      }),

      setDefaultAlt: base.assets.setDefaultAlt.handler(async ({ input, context }) => {
        const { workspace, id, locale, text } = input;
        await requireWorkspace(context.db, workspace);
        const { user, access } = context.event.context;
        // The rule of the procedure names no record, so the locale is not checked before this
        if (!isViewable(localesAnywhere(access!, 'data.edit'), locale)) {
          throw new ORPCError('FORBIDDEN', { message: `You may not edit locale '${locale}'` });
        }
        await context.db.core.transaction(async tx => {
          // Take the workspace write lock, so that no other change of the text or links is lost
          await openChangeSet(tx, { workspaceId: workspace, actor: user.id });
          const asset = found(await tx.assets.getAsset(workspace, id), NOT_FOUND);
          if (asset.kind !== 'image') {
            throw new ORPCError('BAD_REQUEST', { message: 'Only an image has alt text' });
          }
          found(await tx.locales.getLocale(workspace, locale), 'Locale not found');
          await setDefaultAlt(tx, { workspaceId: workspace, actor: user.id }, id, locale, text);
        });
        const row = found(await context.db.assets.getAsset(workspace, id), NOT_FOUND);
        return (await toAssets(context.db, workspace, [row], readableAlt(context)))[0]!;
      }),

      delete: base.assets.delete.handler(async ({ input, context }) => {
        await requireWorkspace(context.db, input.workspace);
        const localeFiles = await context.db.assets.listLocaleFiles(input.workspace, [input.id]);
        const renditions = await renditionsWithFiles(context.db, input.workspace, {
          assetIds: [input.id]
        });
        const retired = await context.db.assetDelivery.listRetiredFiles(input.workspace, [
          input.id
        ]);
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
        await deleteStoredFiles(storage, input.workspace, retired);
        return { deleted: true as const };
      }),

      merge: base.assets.merge.handler(async ({ input, context }) => {
        const { workspace, id, into } = input;
        await requireWorkspace(context.db, workspace);
        if (id === into) {
          throw new ORPCError('BAD_REQUEST', {
            message: 'An asset cannot be merged into itself'
          });
        }
        const { user, access } = context.event.context;
        const actor = user.id;
        const merged = await context.db.core.transaction(async tx => {
          // Take the workspace write lock before reading the links to authorize and change.
          const changeSet = await openChangeSet(tx, { workspaceId: workspace, actor });
          const duplicate = found(await tx.assets.getAsset(workspace, id), NOT_FOUND);
          const original = found(await tx.assets.getAsset(workspace, into), 'Original not found');
          if (duplicate.kind !== original.kind) {
            throw new ORPCError('BAD_REQUEST', {
              message: 'Only assets of the same kind can be merged'
            });
          }
          const existing = await tx.assetLinks.listLinksOfAsset(workspace, into);
          const links = (await tx.assetLinks.listLinksOfAsset(workspace, id)).map(link => ({
            link,
            drop: existing.some(
              other => other.entity_id === link.entity_id && other.role_code === link.role_code
            )
          }));
          const affected = new Set(links.map(({ link }) => link.entity_id));
          for (const { link, drop } of links) {
            if (!drop) continue;
            for (const hidden of await tx.assetLinks.listHiddenOfLink(workspace, link.id)) {
              affected.add(hidden.entity_id);
            }
          }
          for (const entityId of affected) {
            await requireRecordRight(tx, access!, workspace, entityId, 'data.edit', true);
          }

          const ctx = { workspaceId: workspace, actor, changeSet };
          for (const { link, drop } of links) {
            await recordLinkChange(tx, ctx, link, undefined);
            if (drop) {
              // The original is linked there in the same role already
              await tx.assetLinks.deleteLink(workspace, link.id);
            } else {
              await tx.assetLinks.setLinkAsset(workspace, link.id, into);
              await recordLinkChange(tx, ctx, undefined, {
                ...link,
                asset_id: into
              });
            }
          }
          // The original keeps its default alt text and takes that of the duplicate where it has none
          const described = new Set(
            (await tx.assets.listDefaultAlt(workspace, [into])).map(alt => alt.locale)
          );
          const added = (await tx.assets.listDefaultAlt(workspace, [id])).filter(
            alt => !described.has(alt.locale)
          );
          for (const alt of added) await writeDefaultAlt(tx, ctx, into, alt.locale, alt.text);
          // A dropped link changes what its record delivers as much as a moved one does
          await refreshCompletenessBelow(tx, workspace, [
            ...links.map(({ link }) => link.entity_id),
            ...(added.length > 0 ? existing.map(link => link.entity_id) : [])
          ]);
          const { created_by_name: _, usage_count: __, duplicate_of_name: ___, ...row } = original;
          await tx.assets.updateAsset({
            ...row,
            tags: [...new Set([...original.tags, ...duplicate.tags])].sort(),
            updated_by: actor,
            updated_at: new Date()
          });
          // The original takes the captions and language versions it lacks; their files stay in storage
          const addressOf = (file: AssetLocaleFileDb) => `${file.purpose}|${file.locale}`;
          const kept = new Set((await tx.assets.listLocaleFiles(workspace, [into])).map(addressOf));
          const localeFiles: AssetLocaleFileDb[] = [];
          for (const file of await tx.assets.listLocaleFiles(workspace, [id])) {
            if (kept.has(addressOf(file))) {
              localeFiles.push(file);
              continue;
            }
            await tx.assets.deleteLocaleFile(workspace, id, file.purpose, file.locale);
            await tx.assets.putLocaleFile({ ...file, asset_id: into });
          }
          // Links to the images of the duplicate in what was sent go on working
          const keeping = await channelsThatKeep(tx, workspace);
          const renditions: AssetRenditionDb[] = [];
          for (const rendition of await renditionsWithFiles(tx, workspace, { assetIds: [id] })) {
            if (!keeping.has(rendition.channel_code)) {
              renditions.push(rendition);
              continue;
            }
            const { retired_at, ...row } = { retired_at: new Date(), ...rendition };
            await tx.assetDelivery.retireRendition({ ...row, asset_id: into }, retired_at);
          }
          const {
            created_by_name: _a,
            usage_count: _b,
            duplicate_of_name: _c,
            ...deleted
          } = duplicate;
          // Values read from the duplicate are now from the original
          await tx.ai.moveProposalSources(workspace, id, into);
          await tx.workspacePublications.moveReceivedAsset(workspace, id, into);
          const retired = await tx.assetDelivery.listRetiredFiles(workspace, [id]);
          for (const file of retired)
            await tx.assetDelivery.retireFile({ ...file, asset_id: into });
          await tx.assets.deleteAsset(workspace, id);
          return { deleted, localeFiles, renditions };
        });
        // What was sent of the duplicate may be sent again, so its files are kept for the original
        await removeReplacedFile(context.db, storage, workspace, {
          asset_id: into,
          file_key: merged.deleted.file_key
        });
        await removeReplacedLocaleFiles(
          context.db,
          storage,
          workspace,
          merged.localeFiles.map(({ file_key }) => ({ asset_id: into, file_key }))
        );
        await removeRenditionFiles(storage, workspace, merged.renditions);
        const row = found(await context.db.assets.getAsset(workspace, into), NOT_FOUND);
        return (await toAssets(context.db, workspace, [row], readableAlt(context)))[0]!;
      }),

      notDuplicate: base.assets.notDuplicate.handler(async ({ input, context }) => {
        await requireWorkspace(context.db, input.workspace);
        found(
          (await context.db.assets.dismissDuplicate(input.workspace, input.id)) ? true : null,
          NOT_FOUND
        );
        const row = found(await context.db.assets.getAsset(input.workspace, input.id), NOT_FOUND);
        return (await toAssets(context.db, input.workspace, [row], readableAlt(context)))[0]!;
      }),

      deleteUnused: base.assets.deleteUnused.handler(async ({ input, context }) => {
        const { workspace, ids } = input;
        await requireWorkspace(context.db, workspace);
        const localeFiles = await context.db.assets.listLocaleFiles(workspace, ids);
        const renditions = await renditionsWithFiles(context.db, workspace, {
          assetIds: ids
        });
        const retired = await context.db.assetDelivery.listRetiredFiles(workspace, ids);
        const deleted = await context.db.core.transaction(tx =>
          tx.assets.deleteUnusedAssets(workspace, ids)
        );
        const gone = new Set(deleted.map(asset => asset.id));
        for (const asset of deleted) await removeFiles(storage, workspace, asset);
        await removeLocaleFiles(
          storage,
          workspace,
          localeFiles.filter(file => gone.has(file.asset_id))
        );
        await deleteStoredFiles(
          storage,
          workspace,
          retired.filter(file => gone.has(file.asset_id))
        );
        await removeRenditionFiles(
          storage,
          workspace,
          renditions.filter(rendition => gone.has(rendition.asset_id))
        );
        return {
          deleted: [...gone],
          skipped: [...new Set(ids)].filter(id => !gone.has(id))
        };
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
