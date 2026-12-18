import type { Access } from '@hyllahq/api-types/permissions';
import { scopeOf } from '@hyllahq/api-types/permissions';
import {
  type BulkLot,
  type LotBulkResult,
  type LotMatch,
  lotsContract
} from '@hyllahq/api-types/lotsContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import { requireRecordRight } from '../workspace/recordAccess';
import type { LotDb } from './db/lotsDatabase';
import { addLotIdentifiers, createLot, LotError, toLots, writeLotValues } from './lotService';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(lotsContract).$context<Context>().use(enforceAccess);

/** Thrown to roll back what a dry run wrote; carries the outcome out of the transaction. */
class DryRunRollback extends Error {
  constructor(readonly outcome: { status: LotBulkResult['status']; id: string }) {
    super('dry run');
  }
}

/** Turns what a lot write refuses into the error of the API. */
const refuse = (error: unknown): never => {
  if (error instanceof LotError) {
    const code =
      error.code === 'not_found'
        ? 'NOT_FOUND'
        : error.code === 'conflict'
          ? 'CONFLICT'
          : 'BAD_REQUEST';
    throw new ORPCError(code, {
      message: error.message,
      data: error.fieldErrors === undefined ? undefined : { field_errors: error.fieldErrors }
    });
  }
  if (error instanceof DatabaseError && error.code === 'unique') {
    throw new ORPCError('CONFLICT', { message: 'The code or identifier is already in use' });
  }
  if (error instanceof DatabaseError && error.code === 'foreign') {
    throw new ORPCError('BAD_REQUEST', { message: 'Something it refers to does not exist' });
  }
  throw error;
};

const lotOf = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  id: string,
  edit: boolean
) => {
  const lot = found(await db.lots.getLot(workspace, id), 'Lot not found');
  await requireRecordRight(
    db,
    access,
    workspace,
    lot.entity_id,
    edit ? 'data.edit' : 'data.view',
    true
  );
  return lot;
};

const resolveMatch = async (db: DatabaseAdapter, workspace: string, match: LotMatch) => {
  if ('id' in match) return db.lots.getLot(workspace, match.id);
  if ('identifier' in match) {
    return db.lots.findByIdentifier(workspace, match.identifier.system, match.identifier.id);
  }
  return db.lots.findByCode(workspace, match.entity_id, match.kind, match.code);
};

/** Writes one lot of a bulk call; the caller isolates it in a transaction. */
const writeBulkLot = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  item: BulkLot,
  now: Date
): Promise<{ status: LotBulkResult['status']; id: string }> => {
  const existing = await resolveMatch(db, workspace, item.match);
  if (existing) {
    await requireRecordRight(db, access, workspace, existing.entity_id, 'data.edit', true);
    let changed = false;
    if (item.status !== undefined && item.status !== existing.status) {
      await db.lots.updateStatus(workspace, existing.id, item.status, now);
      changed = true;
    }
    changed = (await addLotIdentifiers(db, workspace, existing.id, item.identifiers)) || changed;
    changed = (await writeLotValues(db, workspace, existing, item.values, now)) || changed;
    return { status: changed ? 'updated' : 'unchanged', id: existing.id };
  }

  if (item.create === undefined) throw new LotError('not_found', 'Lot not found');
  const { entity_id, kind, code, parent_code } = item.create;
  await requireRecordRight(db, access, workspace, entity_id, 'data.edit', true);
  let parentId: string | null = null;
  if (parent_code !== undefined) {
    const parent = await db.lots.findByCode(workspace, entity_id, 'batch', parent_code);
    if (!parent) throw new LotError('not_found', `Batch '${parent_code}' not found`);
    parentId = parent.id;
  }
  const lot = await createLot(
    db,
    workspace,
    { entity_id, kind, code, parent_lot_id: parentId, status: item.status },
    now
  );
  const identifiers =
    'identifier' in item.match ? [item.match.identifier, ...item.identifiers] : item.identifiers;
  await addLotIdentifiers(db, workspace, lot.id, identifiers);
  await writeLotValues(db, workspace, lot, item.values, now);
  return { status: 'created', id: lot.id };
};

const bulkResultOf = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  item: BulkLot,
  index: number,
  dryRun: boolean
): Promise<LotBulkResult> => {
  const ref = item.ref === undefined ? {} : { ref: item.ref };
  const now = new Date();
  try {
    let outcome: { status: LotBulkResult['status']; id: string };
    try {
      outcome = await db.core.transaction(async tx => {
        const written = await writeBulkLot(tx, access, workspace, item, now);
        if (dryRun) throw new DryRunRollback(written);
        return written;
      });
    } catch (error) {
      if (!(error instanceof DryRunRollback)) throw error;
      outcome = error.outcome;
    }
    return { index, ...ref, status: outcome.status, ...(dryRun ? {} : { id: outcome.id }) };
  } catch (error) {
    const failure = (code: string, message: string, field_errors?: Record<string, string>) => ({
      index,
      ...ref,
      status: 'error' as const,
      error: { code, message, ...(field_errors === undefined ? {} : { field_errors }) }
    });
    if (error instanceof LotError) return failure(error.code, error.message, error.fieldErrors);
    if (error instanceof ORPCError) {
      return failure(error.status === 403 ? 'forbidden' : 'not_found', error.message);
    }
    if (error instanceof DatabaseError && error.code === 'unique') {
      return failure('conflict', 'The code or identifier is already in use');
    }
    if (error instanceof DatabaseError && error.code === 'foreign') {
      return failure('invalid', 'Something it refers to does not exist');
    }
    throw error;
  }
};

const router = base.router({
  lots: {
    kinds: base.lots.kinds.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const kinds = await context.db.lots.listKindGroups(input.workspace);
      return {
        kinds: (['batch', 'serial'] as const).map(
          kind => kinds.find(entry => entry.kind === kind) ?? { kind, group_ids: [] }
        )
      };
    }),

    setKind: base.lots.setKind.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const groupIds = [...new Set(input.group_ids)];
      try {
        await context.db.core.transaction(tx =>
          tx.lots.setKindGroups(input.workspace, input.kind, groupIds)
        );
      } catch (error) {
        if (error instanceof DatabaseError && error.code === 'foreign') {
          throw new ORPCError('BAD_REQUEST', { message: 'Attribute group not found' });
        }
        throw error;
      }
      return { kind: input.kind, group_ids: groupIds };
    }),

    list: base.lots.list.handler(async ({ input, context }) => {
      const { db } = context;
      const access = context.event.context.access!;
      await requireWorkspace(db, input.workspace);
      if (input.entity_id !== undefined) {
        await requireRecordRight(db, access, input.workspace, input.entity_id, 'data.view', true);
      } else if (scopeOf(access, 'data.view') !== 'all') {
        throw new ORPCError('FORBIDDEN', {
          message: 'Name the record: your access is limited to catalogs'
        });
      }
      const { workspace, limit, after, ...filter } = input;
      const rows = await db.lots.list(workspace, { ...filter, after, limit: limit + 1 });
      const page = rows.slice(0, limit);
      return {
        items: await toLots(db, workspace, page),
        next: rows.length > limit ? (page.at(-1)?.id ?? null) : null
      };
    }),

    count: base.lots.count.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return context.db.lots.countForEntity(input.workspace, input.entity_id);
    }),

    get: base.lots.get.handler(async ({ input, context }) => {
      const lot = await lotOf(
        context.db,
        context.event.context.access!,
        input.workspace,
        input.id,
        false
      );
      return (await toLots(context.db, input.workspace, [lot]))[0]!;
    }),

    create: base.lots.create.handler(async ({ input, context }) => {
      const { workspace, values, identifiers, ...fields } = input;
      await requireWorkspace(context.db, workspace);
      try {
        const lot = await context.db.core.transaction(async tx => {
          const now = new Date();
          const created = await createLot(tx, workspace, fields, now);
          await addLotIdentifiers(tx, workspace, created.id, identifiers);
          await writeLotValues(tx, workspace, created, values, now);
          return (await toLots(tx, workspace, [created]))[0]!;
        });
        return lot;
      } catch (error) {
        return refuse(error);
      }
    }),

    update: base.lots.update.handler(async ({ input, context }) => {
      const { db } = context;
      const { workspace } = input;
      const lot = await lotOf(db, context.event.context.access!, workspace, input.id, true);
      try {
        return await db.core.transaction(async tx => {
          const now = new Date();
          if (input.status !== undefined && input.status !== lot.status) {
            await tx.lots.updateStatus(workspace, lot.id, input.status, now);
          }
          await writeLotValues(tx, workspace, lot, input.values, now);
          const current = found(await tx.lots.getLot(workspace, lot.id), 'Lot not found');
          return (await toLots(tx, workspace, [current]))[0]!;
        });
      } catch (error) {
        return refuse(error);
      }
    }),

    delete: base.lots.delete.handler(async ({ input, context }) => {
      const { db } = context;
      const lot = await lotOf(db, context.event.context.access!, input.workspace, input.id, true);
      await db.core.transaction(async tx => {
        if (await tx.lots.hasChildren(input.workspace, lot.id)) {
          throw new ORPCError('CONFLICT', {
            message: 'Delete the serial items of this batch first'
          });
        }
        await tx.lots.deleteLot(input.workspace, lot.id);
      });
      return { ok: true as const };
    }),

    bulk: base.lots.bulk.handler(async ({ input, context }) => {
      const { db } = context;
      const access = context.event.context.access!;
      await requireWorkspace(db, input.workspace);
      const results: LotBulkResult[] = [];
      for (const [index, item] of input.lots.entries()) {
        results.push(await bulkResultOf(db, access, input.workspace, item, index, input.dry_run));
      }
      const counts = { created: 0, updated: 0, unchanged: 0, error: 0 };
      for (const result of results) counts[result.status] += 1;
      return { results, counts };
    })
  }
});

export { router as lotsRouter };

export const createLotsHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({
    db,
    event: event as AuthenticatedEvent
  }));

export type { LotDb };
