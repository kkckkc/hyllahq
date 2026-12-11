import { unscoped, valuesContract } from '@hyllahq/api-types/valuesContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { AttributeValueError } from '../attributes/attributeValues';
import { enforceAccess } from '../../utils/access';
import { isViewable, viewableAttributes, viewableLocales } from '../workspace/recordAccess';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import {
  entityChain,
  isOutdated,
  markCurrent,
  readValues,
  removeValue,
  setValue,
  OwnershipError,
  ValueError
} from './valueService';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(valuesContract).$context<Context>().use(enforceAccess);

/** The API says `*` for not scoped; storage says `''`. */
export const toStored = (scope: string) => (scope === unscoped ? '' : scope);
const toApi = (scope: string) => (scope === '' ? unscoped : scope);

const toApiValue = ({
  attribute_id,
  value,
  inherited,
  overridden,
  dormant,
  from,
  fallback,
  source_locale,
  outdated,
  conflicts
}: Awaited<ReturnType<typeof readValues>>[number]) => ({
  attribute_id,
  value,
  inherited,
  overridden,
  dormant,
  source_locale: source_locale && toApi(source_locale),
  outdated,
  fallback: fallback && { locale: toApi(fallback.locale) },
  from: { ...from, locale: toApi(from.locale), channel: toApi(from.channel) },
  conflicts
});

/** Service errors are about what the caller asked for. */
const orBadRequest = async <T>(promise: Promise<T>) => {
  try {
    return await promise;
  } catch (error) {
    if (error instanceof OwnershipError) {
      throw new ORPCError('FORBIDDEN', { message: error.message });
    }
    if (error instanceof ValueError || error instanceof AttributeValueError) {
      const missing = /^(Entity|Attribute) not found$/.test(error.message);
      throw new ORPCError(missing ? 'NOT_FOUND' : 'BAD_REQUEST', { message: error.message });
    }
    throw error;
  }
};

const values = base.values;

const router = base.router({
  values: {
    list: values.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      found(await context.db.entities.getEntity(input.workspace, input.id), 'Entity not found');
      const resolved = await orBadRequest(
        readValues(context.db, input.workspace, input.id, {
          locale: toStored(input.locale),
          channel: toStored(input.channel),
          includeDormant: input.include_dormant === 'true'
        })
      );
      const readable = await viewableAttributes(
        context.db,
        context.event.context.access!,
        input.workspace,
        input.id
      );
      return resolved.filter(value => readable(value.attribute_id)).map(toApiValue);
    }),

    candidates: values.candidates.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      found(await context.db.entities.getEntity(input.workspace, input.id), 'Entity not found');
      const candidates = await context.db.values.listCandidates(input.workspace, [input.id]);
      const reach = await viewableLocales(
        context.db,
        context.event.context.access!,
        input.workspace,
        input.id
      );
      const readable = await viewableAttributes(
        context.db,
        context.event.context.access!,
        input.workspace,
        input.id
      );
      const chain = await orBadRequest(entityChain(context.db, input.workspace, input.id));
      return Promise.all(
        candidates
          .filter(
            candidate => isViewable(reach, candidate.locale) && readable(candidate.attribute_id)
          )
          .map(async candidate => ({
            attribute_id: candidate.attribute_id,
            locale: toApi(candidate.locale),
            channel: toApi(candidate.channel),
            source: candidate.source,
            state: candidate.state,
            value: candidate.value,
            source_locale: candidate.source_locale,
            outdated: await isOutdated(context.db, input.workspace, chain, candidate)
          }))
      );
    }),

    get: values.get.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      found(await context.db.entities.getEntity(input.workspace, input.id), 'Entity not found');
      const resolved = await orBadRequest(
        readValues(context.db, input.workspace, input.id, {
          locale: toStored(input.locale),
          channel: toStored(input.channel)
        })
      );
      const match = resolved.find(value => value.attribute_id === input.attribute_id);
      return toApiValue(found(match ?? null, 'No value'));
    }),

    set: values.set.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const locale = toStored(input.locale);
      const channel = toStored(input.channel);
      await orBadRequest(
        setValue(
          context.db,
          { workspaceId: input.workspace, actor: context.event.context.user.id },
          { entityId: input.id, attributeId: input.attribute_id, locale, channel, source: 'ui' },
          input.value,
          input.source_locale === undefined ? {} : { sourceLocale: toStored(input.source_locale) }
        )
      );
      const resolved = await readValues(context.db, input.workspace, input.id, { locale, channel });
      const match = resolved.find(value => value.attribute_id === input.attribute_id);
      return match ? toApiValue(match) : null;
    }),

    markCurrent: values.markCurrent.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      await orBadRequest(
        markCurrent(
          context.db,
          { workspaceId: input.workspace, actor: context.event.context.user.id },
          {
            entityId: input.id,
            attributeId: input.attribute_id,
            locale: toStored(input.locale),
            channel: toStored(input.channel),
            source: 'ui'
          }
        )
      );
      return { ok: true };
    }),

    remove: values.remove.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const removed = await orBadRequest(
        removeValue(
          context.db,
          { workspaceId: input.workspace, actor: context.event.context.user.id },
          {
            entityId: input.id,
            attributeId: input.attribute_id,
            locale: toStored(input.locale),
            channel: toStored(input.channel),
            source: 'ui'
          }
        )
      );
      if (!removed) throw new ORPCError('NOT_FOUND', { message: 'Value not found' });
      return { ok: true };
    })
  }
});

export const createValuesHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({ db, event: event as AuthenticatedEvent }));
