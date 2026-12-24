import type { ValueScope } from './valueScope';
import { unscoped, valuesContract } from '@hyllahq/api-types/valuesContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { type AuthenticatedEvent, auditSourceOf, tokenIdOf } from '../../middleware/auth';
import { AttributeValueError } from '@hyllahq/api-types/attributeTypes/definition';
import { enforceAccess } from '../../utils/access';
import { viewableValues } from '../workspace/recordAccess';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import {
  clearOverrideReview,
  entityChain,
  isOutdated,
  markCurrent,
  markOverrideReviewed,
  readValues,
  removeValue,
  setValue,
  OwnershipError,
  provenanceOf,
  type Provenance,
  type ReadValue,
  ValueError,
  type WriteContext
} from './valueService';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(valuesContract).$context<Context>().use(enforceAccess);

/** The API says `*` for not scoped; storage says `''`. */
export const toStored = (scope: string) => (scope === unscoped ? '' : scope);
export const toApi = (scope: string) => (scope === '' ? unscoped : scope);

const toStoredScope = ({ locale, catalog, channel }: ValueScope): ValueScope => ({
  locale: toStored(locale),
  catalog: toStored(catalog),
  channel: toStored(channel)
});
const toApiScope = ({ locale, catalog, channel }: ValueScope): ValueScope => ({
  locale: toApi(locale),
  catalog: toApi(catalog),
  channel: toApi(channel)
});

/** Who writes through this call: the user, and the API token when it is a token call. */
export const writeContext = (context: Context, workspaceId: string): WriteContext => ({
  workspaceId,
  actor: context.event.context.user.id,
  token: tokenIdOf(context.event),
  changeSource: auditSourceOf(context.event)
});

export type Names = { users: Map<string, string>; tokens: Map<string, string> };

/** The names of the users and tokens the provenance of a response refers to, read once each. */
export const namesFor = async (
  db: DatabaseAdapter,
  provenances: Pick<Provenance, 'actor' | 'token'>[]
): Promise<Names> => {
  const ids = (pick: (provenance: Pick<Provenance, 'actor' | 'token'>) => string | null) => [
    ...new Set(provenances.map(pick).filter(id => id !== null))
  ];
  const users = await Promise.all(
    ids(provenance => provenance.actor).map(async id => {
      const user = await db.auth.getUser(id);
      return [id, user?.display_name ?? id] as const;
    })
  );
  const tokens = await Promise.all(
    ids(provenance => provenance.token).map(async id => {
      const token = await db.apiTokens.getToken(id);
      return [id, token?.name ?? id] as const;
    })
  );
  return { users: new Map(users), tokens: new Map(tokens) };
};

export const toApiProvenance = (provenance: Provenance, names: Names) => ({
  source: provenance.source,
  actor:
    provenance.actor === null
      ? null
      : {
          id: provenance.actor,
          name: names.users.get(provenance.actor) ?? provenance.actor
        },
  token:
    provenance.token === null
      ? null
      : {
          id: provenance.token,
          name: names.tokens.get(provenance.token) ?? provenance.token
        },
  job: provenance.job,
  raw_ref: provenance.raw_ref,
  updated_at: provenance.updated_at.toISOString()
});

const provenancesOf = (values: ReadValue[]) =>
  values.flatMap(value => [
    value.provenance,
    ...value.conflicts.map(conflict => conflict.provenance),
    ...value.precedence.candidates.map(candidate => candidate.provenance),
    ...(value.review ? [{ actor: value.review.by, token: null }] : [])
  ]);

const toApiValue =
  (names: Names) =>
  ({
    attribute_id,
    value,
    inherited,
    overridden,
    review,
    dormant,
    from,
    fallback,
    source_locale,
    outdated,
    conflicts,
    provenance,
    precedence
  }: ReadValue) => ({
    attribute_id,
    value,
    inherited,
    overridden,
    review: review && {
      by:
        review.by === null
          ? null
          : { id: review.by, name: names.users.get(review.by) ?? review.by },
      at: review.at.toISOString()
    },
    dormant,
    source_locale: source_locale && toApi(source_locale),
    outdated,
    fallback: fallback && { locale: toApi(fallback.locale) },
    from: { ...from, ...toApiScope(from) },
    conflicts: conflicts.map(conflict => ({
      ...conflict,
      provenance: toApiProvenance(conflict.provenance, names)
    })),
    provenance: toApiProvenance(provenance, names),
    precedence: {
      policy: [...precedence.policy],
      policy_from: precedence.policy_from,
      candidates: precedence.candidates.map(candidate => ({
        ...candidate,
        ...toApiScope(candidate),
        provenance: toApiProvenance(candidate.provenance, names)
      }))
    }
  });

/** Values as the API returns them, with the names their provenance refers to. */
const toApiValues = async (db: DatabaseAdapter, values: ReadValue[]) => {
  const names = await namesFor(db, provenancesOf(values));
  return values.map(toApiValue(names));
};

/** Service errors are about what the caller asked for. */
export const orBadRequest = async <T>(promise: Promise<T>) => {
  try {
    return await promise;
  } catch (error) {
    if (error instanceof OwnershipError) {
      throw new ORPCError('FORBIDDEN', { message: error.message });
    }
    if (error instanceof ValueError || error instanceof AttributeValueError) {
      const missing = /^(Entity|Attribute) not found$/.test(error.message);
      throw new ORPCError(missing ? 'NOT_FOUND' : 'BAD_REQUEST', {
        message: error.message
      });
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
      const readable = await viewableValues(
        context.db,
        context.event.context.access!,
        input.workspace,
        input.id
      );
      const resolved = await orBadRequest(
        readValues(
          context.db,
          input.workspace,
          input.id,
          {
            ...toStoredScope(input),
            includeDormant: input.include_dormant === 'true'
          },
          { readable }
        )
      );
      return toApiValues(context.db, resolved);
    }),

    candidates: values.candidates.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      found(await context.db.entities.getEntity(input.workspace, input.id), 'Entity not found');
      const candidates = await context.db.values.listCandidates(input.workspace, [input.id]);
      const readable = await viewableValues(
        context.db,
        context.event.context.access!,
        input.workspace,
        input.id
      );
      const chain = await orBadRequest(entityChain(context.db, input.workspace, input.id));
      const visible = candidates.filter(candidate =>
        readable(candidate.attribute_id, candidate.locale)
      );
      const names = await namesFor(context.db, visible.map(provenanceOf));
      return Promise.all(
        visible.map(async candidate => ({
          attribute_id: candidate.attribute_id,
          ...toApiScope(candidate),
          source: candidate.source,
          state: candidate.state,
          value: candidate.value,
          source_locale: candidate.source_locale,
          outdated: await isOutdated(context.db, input.workspace, chain, candidate),
          provenance: toApiProvenance(provenanceOf(candidate), names)
        }))
      );
    }),

    get: values.get.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      found(await context.db.entities.getEntity(input.workspace, input.id), 'Entity not found');
      const readable = await viewableValues(
        context.db,
        context.event.context.access!,
        input.workspace,
        input.id
      );
      const resolved = await orBadRequest(
        readValues(context.db, input.workspace, input.id, toStoredScope(input), { readable })
      );
      const match = found(
        resolved.find(value => value.attribute_id === input.attribute_id) ?? null,
        'No value'
      );
      const [value] = await toApiValues(context.db, [match]);
      return value!;
    }),

    set: values.set.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const scope = toStoredScope(input);
      await orBadRequest(
        setValue(
          context.db,
          writeContext(context, input.workspace),
          {
            entityId: input.id,
            attributeId: input.attribute_id,
            ...scope,
            source: 'ui'
          },
          input.value,
          input.source_locale === undefined ? {} : { sourceLocale: toStored(input.source_locale) }
        )
      );
      const readable = await viewableValues(
        context.db,
        context.event.context.access!,
        input.workspace,
        input.id
      );
      const resolved = await readValues(context.db, input.workspace, input.id, scope, { readable });
      const match = resolved.find(value => value.attribute_id === input.attribute_id);
      return match ? (await toApiValues(context.db, [match]))[0]! : null;
    }),

    markCurrent: values.markCurrent.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      await orBadRequest(
        markCurrent(context.db, writeContext(context, input.workspace), {
          entityId: input.id,
          attributeId: input.attribute_id,
          ...toStoredScope(input),
          source: 'ui'
        })
      );
      return { ok: true };
    }),

    markReviewed: values.markReviewed.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      await orBadRequest(
        markOverrideReviewed(context.db, writeContext(context, input.workspace), {
          entityId: input.id,
          attributeId: input.attribute_id,
          ...toStoredScope(input)
        })
      );
      return { ok: true };
    }),

    clearReview: values.clearReview.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      found(await context.db.entities.getEntity(input.workspace, input.id), 'Entity not found');
      await clearOverrideReview(context.db, writeContext(context, input.workspace), {
        entityId: input.id,
        attributeId: input.attribute_id,
        ...toStoredScope(input)
      });
      return { ok: true };
    }),

    remove: values.remove.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const removed = await orBadRequest(
        removeValue(context.db, writeContext(context, input.workspace), {
          entityId: input.id,
          attributeId: input.attribute_id,
          ...toStoredScope(input),
          source: 'ui'
        })
      );
      if (!removed) throw new ORPCError('NOT_FOUND', { message: 'Value not found' });
      return { ok: true };
    })
  }
});

export { router as valuesRouter };

export const createValuesHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({
    db,
    event: event as AuthenticatedEvent
  }));
