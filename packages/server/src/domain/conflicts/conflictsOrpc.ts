import { sameScope } from '../values/valueScope';
import { conflictsContract } from '@hyllahq/api-types/conflictsContract';
import { UI_SOURCE } from '@hyllahq/api-types/attributeOwnership';
import type { Access } from '@hyllahq/api-types/permissions';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { type AuthenticatedEvent, auditSourceOf, tokenIdOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { requireWorkspace } from '../../utils/orpcHelpers';
import { readTitles } from '../variants/variantTree';
import { provenanceOf } from '../values/valueService';
import { namesFor, toApi, toApiProvenance } from '../values/valuesOrpc';
import {
  groupsByAttribute,
  requireRecordRight,
  rightOnRecord,
  valueReachesOf
} from '../workspace/recordAccess';
import { conflictRevision } from './conflictRevision';
import {
  ConflictBlockedError,
  ConflictNotFoundError,
  ConflictStaleError,
  resolveConflict
} from './conflictService';
import type { ConflictDb } from './db/conflictsDatabase';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(conflictsContract).$context<Context>().use(enforceAccess);

const accessOf = (context: Context) => context.event.context.access!;

/** The conflicts on values the user can read: on records, locales and attributes in reach. */
export const readableConflicts = async (
  context: Context,
  workspace: string,
  conflicts: ConflictDb[]
) => {
  const groups = await groupsByAttribute(context.db, workspace);
  const visible: ConflictDb[] = [];
  for (const conflict of conflicts) {
    const right = await rightOnRecord(
      context.db,
      accessOf(context),
      workspace,
      conflict.entity_id,
      'data.view',
      {
        locale: conflict.locale,
        catalog: conflict.catalog,
        channel: conflict.channel,
        attributeGroups: groups.get(conflict.attribute_id) ?? []
      }
    );
    if (right === 'allowed') visible.push(conflict);
  }
  return visible;
};

/** Conflicts as the API returns them, with the current provenance of both values. */
const toApiConflicts = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  conflicts: ConflictDb[]
) => {
  const entityIds = [...new Set(conflicts.map(conflict => conflict.entity_id))];
  const reaches = await valueReachesOf(db, access, workspace, entityIds);
  const [titles, attributes, candidates, entities] = await Promise.all([
    readTitles(db, workspace, entityIds, reaches),
    db.attributes.listAttributes(workspace, true),
    db.values.listCandidates(workspace, entityIds),
    Promise.all(entityIds.map(id => db.entities.getEntity(workspace, id)))
  ]);
  const typeOf = new Map(
    entities.flatMap(entity => (entity ? [[entity.id, entity.entity_type_id] as const] : []))
  );
  const attributeById = new Map(attributes.map(attribute => [attribute.id, attribute]));
  const candidateOf = (conflict: ConflictDb, source: string) =>
    candidates.find(
      candidate =>
        candidate.entity_id === conflict.entity_id &&
        candidate.attribute_id === conflict.attribute_id &&
        sameScope(candidate, conflict) &&
        candidate.source === source
    ) ?? null;
  const pairs = conflicts.map(conflict => ({
    conflict,
    manual: candidateOf(conflict, UI_SOURCE),
    upstream: candidateOf(conflict, conflict.source)
  }));
  const provenances = pairs.flatMap(({ manual, upstream }) =>
    [manual, upstream].flatMap(candidate => (candidate ? [provenanceOf(candidate)] : []))
  );
  // Who resolved a conflict is named like the writer of a value
  const resolvers = conflicts.flatMap(conflict =>
    conflict.resolved_by === null
      ? []
      : [
          {
            source: UI_SOURCE,
            actor: conflict.resolved_by,
            token: null,
            job: null,
            raw_ref: null,
            updated_at: conflict.updated_at
          }
        ]
  );
  const names = await namesFor(db, [...provenances, ...resolvers]);
  return pairs.map(({ conflict, manual, upstream }) => {
    const attribute = attributeById.get(conflict.attribute_id);
    return {
      id: conflict.id,
      entity: {
        id: conflict.entity_id,
        entity_type_id: typeOf.get(conflict.entity_id) ?? '',
        title: titles.get(conflict.entity_id) ?? conflict.entity_id
      },
      attribute: {
        id: conflict.attribute_id,
        code: attribute?.code ?? conflict.attribute_id,
        label: attribute?.label ?? conflict.attribute_id
      },
      locale: toApi(conflict.locale),
      catalog: toApi(conflict.catalog),
      channel: toApi(conflict.channel),
      source: conflict.source,
      manual_value: conflict.manual_value,
      upstream_value: conflict.upstream_value,
      revision: conflictRevision(conflict.manual_value, conflict.upstream_value),
      manual_provenance: manual && toApiProvenance(provenanceOf(manual), names),
      upstream_provenance: upstream && toApiProvenance(provenanceOf(upstream), names),
      job: conflict.job,
      status: conflict.status,
      resolved_by:
        conflict.resolved_by === null
          ? null
          : {
              id: conflict.resolved_by,
              name: names.users.get(conflict.resolved_by) ?? conflict.resolved_by
            },
      resolved_at: conflict.resolved_at?.toISOString() ?? null,
      created_at: conflict.created_at.toISOString(),
      updated_at: conflict.updated_at.toISOString()
    };
  });
};

const conflicts = base.conflicts;

const router = base.router({
  conflicts: {
    list: conflicts.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const { workspace, limit, offset, ...filter } = input;
      const visible = await readableConflicts(
        context,
        workspace,
        await context.db.conflicts.listConflicts(workspace, filter)
      );
      return {
        items: await toApiConflicts(
          context.db,
          accessOf(context),
          workspace,
          visible.slice(offset, offset + limit)
        ),
        total: visible.length
      };
    }),

    count: conflicts.count.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const open = await context.db.conflicts.listConflicts(input.workspace, {
        status: 'open',
        ...(input.job === undefined ? {} : { job: input.job })
      });
      return { open: (await readableConflicts(context, input.workspace, open)).length };
    }),

    resolve: conflicts.resolve.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const conflict = await context.db.conflicts.getConflict(input.workspace, input.id);
      if (!conflict) throw new ORPCError('NOT_FOUND', { message: 'Conflict not found' });
      const groups = await groupsByAttribute(context.db, input.workspace);
      await requireRecordRight(
        context.db,
        accessOf(context),
        input.workspace,
        conflict.entity_id,
        'data.edit',
        true,
        {
          locale: conflict.locale,
          catalog: conflict.catalog,
          channel: conflict.channel,
          attributeGroups: groups.get(conflict.attribute_id) ?? []
        }
      );
      try {
        const resolved = await resolveConflict(
          context.db,
          {
            workspaceId: input.workspace,
            actor: context.event.context.user.id,
            token: tokenIdOf(context.event),
            changeSource: auditSourceOf(context.event)
          },
          input.id,
          input.resolution,
          input.revision
        );
        const [result] = await toApiConflicts(context.db, accessOf(context), input.workspace, [
          resolved
        ]);
        return result!;
      } catch (error) {
        if (error instanceof ConflictNotFoundError) {
          throw new ORPCError('NOT_FOUND', { message: error.message });
        }
        if (error instanceof ConflictStaleError || error instanceof ConflictBlockedError) {
          throw new ORPCError('CONFLICT', { message: error.message });
        }
        throw error;
      }
    })
  }
});

export const createConflictsHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({
    db,
    event: event as AuthenticatedEvent
  }));
