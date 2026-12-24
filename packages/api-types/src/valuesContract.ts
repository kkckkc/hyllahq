import { oc } from '@orpc/contract';
import { access } from './accessMeta';
import { z } from 'zod';
import { policyOriginSchema } from './attributeOwnership';

/** Written in place of a locale, catalog or channel for a value that is not scoped by it. Never null. */
export const unscoped = '*';

export const scopeSchema = z
  .string()
  .min(1)
  .max(64)
  .describe(
    `A locale, catalog or channel code, or '${unscoped}' for a value that is not scoped by it`
  );

const address = z.object({
  workspace: z.string(),
  id: z.string().describe('The entity'),
  attribute_id: z.string(),
  locale: scopeSchema,
  catalog: scopeSchema,
  channel: scopeSchema
});

export const provenanceSchema = z
  .object({
    source: z.string().describe('The source that wrote the value, such as `ui` or `import:erp`'),
    actor: z
      .object({ id: z.string(), name: z.string() })
      .nullable()
      .describe('The user who wrote the value; null for system writes'),
    token: z
      .object({ id: z.string(), name: z.string() })
      .nullable()
      .describe('The API token the value was written through; null for sessions and jobs'),
    job: z.string().nullable().describe('The job run that wrote the value, such as an import'),
    raw_ref: z
      .string()
      .nullable()
      .describe('Where in the upstream input the value was read, such as a file row and column'),
    updated_at: z.string().describe('When the value was written, ISO 8601')
  })
  .describe('Where a stored value came from');

export type ValueProvenance = z.infer<typeof provenanceSchema>;

export const precedenceOutcomes = [
  'won',
  'lower_precedence',
  'same_rank_by_name',
  'not_allowed',
  'not_active'
] as const;

export type PrecedenceOutcome = (typeof precedenceOutcomes)[number];

const precedenceSchema = z
  .object({
    policy: z.array(z.string()).describe('The sources that may write, highest precedence first'),
    policy_from: policyOriginSchema,
    candidates: z
      .array(
        z.object({
          entity_id: z.string(),
          locale: scopeSchema,
          catalog: scopeSchema,
          channel: scopeSchema,
          source: z.string(),
          value: z.unknown(),
          rank: z
            .number()
            .int()
            .nullable()
            .describe('Position in the policy, lower wins; null when the policy does not list it'),
          pattern: z.string().nullable().describe('The policy entry the source matched'),
          outcome: z
            .enum(precedenceOutcomes)
            .describe(
              'won; lower_precedence: a source ranked higher won; same_rank_by_name: ranked the ' +
                'same and lost on source name; not_allowed: the policy does not list the source; ' +
                'not_active: proposed or rejected'
            ),
          provenance: provenanceSchema
        })
      )
      .describe(
        'Every candidate resolution looked at, in the order it did: each entity from the record ' +
          'up to the one holding the value, and on it each address up to the one that won. ' +
          'Losing candidates are kept'
      )
  })
  .describe('Why the value shown won');

export type ValuePrecedence = z.infer<typeof precedenceSchema>;

const resolvedValueSchema = z.object({
  attribute_id: z.string(),
  value: z.unknown(),
  inherited: z.boolean().describe('True when the value is set on an ancestor, not on the entity'),
  overridden: z
    .boolean()
    .describe('True when the entity sets its own value over one set on an ancestor'),
  review: z
    .object({
      by: z
        .object({ id: z.string(), name: z.string() })
        .nullable()
        .describe('The user who confirmed it; null when it was not a user'),
      at: z.string().describe('When it was confirmed, ISO 8601')
    })
    .nullable()
    .describe(
      'Who confirmed that the entity is meant to have its own value over an inherited one; null ' +
        'when nobody has, or when the value or the one it replaces changed since'
    ),
  dormant: z
    .boolean()
    .describe('True when the attribute is outside the family of the entity; hidden by default'),
  source_locale: scopeSchema
    .nullable()
    .describe('The locale the value was translated from; null when it is not a translation'),
  outdated: z
    .boolean()
    .describe('True when the source of a translation changed after it was written or confirmed'),
  fallback: z
    .object({ locale: scopeSchema })
    .nullable()
    .describe('The locale the value is taken from, when a fallback locale supplied it'),
  from: z.object({
    entity_id: z.string().describe('The entity holding the value; a parent when inherited'),
    locale: scopeSchema,
    catalog: scopeSchema,
    channel: scopeSchema,
    source: z.string()
  }),
  conflicts: z
    .array(
      z.object({
        source: z.string(),
        value: z.unknown(),
        provenance: provenanceSchema,
        conflict_id: z
          .string()
          .nullable()
          .describe(
            'The open conflict between this value and the one set by hand, to review; null when ' +
              'there is none'
          ),
        conflict_revision: z
          .string()
          .nullable()
          .describe('The revision of that conflict, sent to resolve it; null when there is none')
      })
    )
    .describe(
      'Other sources that set a different value at the same address and lost on precedence'
    ),
  provenance: provenanceSchema,
  precedence: precedenceSchema
});

const candidateSchema = z.object({
  attribute_id: z.string(),
  locale: scopeSchema,
  catalog: scopeSchema,
  channel: scopeSchema,
  source: z.string(),
  state: z.enum(['active', 'proposed', 'rejected']),
  value: z.unknown(),
  source_locale: scopeSchema.nullable(),
  outdated: z.boolean(),
  provenance: provenanceSchema
});

/** Anyone signed in can read; changes require the data.edit capability. */
export const valuesContract = {
  values: {
    list: oc
      .meta(
        access({
          capability: 'data.view',
          entity: ['id'],
          locale: 'locale',
          catalog: 'catalog',
          channel: 'channel',
          attribute: 'attribute_id'
        })
      )
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}/values',
        description:
          'Every attribute with a value for the entity, resolved for the locale and the channel or catalog. A channel also shows the content of the catalog it belongs to, so name only one of them'
      })
      .input(
        z.object({
          workspace: z.string(),
          id: z.string(),
          locale: scopeSchema,
          catalog: scopeSchema.default(unscoped),
          channel: scopeSchema,
          include_dormant: z
            .enum(['true', 'false'])
            .default('false')
            .describe('Also list values kept for attributes outside the family')
        })
      )
      .output(z.array(resolvedValueSchema)),
    candidates: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}/value-candidates',
        description: 'What is stored on the entity itself, before resolution'
      })
      .input(z.object({ workspace: z.string(), id: z.string() }))
      .output(z.array(candidateSchema)),
    get: oc
      .meta(
        access({
          capability: 'data.view',
          entity: ['id'],
          locale: 'locale',
          catalog: 'catalog',
          channel: 'channel',
          attribute: 'attribute_id'
        })
      )
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}/values/{attribute_id}/{locale}/{catalog}/{channel}'
      })
      .input(address)
      .output(resolvedValueSchema),
    set: oc
      .meta(
        access({
          capability: 'data.edit',
          entity: ['id'],
          locale: 'locale',
          catalog: 'catalog',
          channel: 'channel',
          attribute: 'attribute_id'
        })
      )
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/entities/{id}/values/{attribute_id}/{locale}/{catalog}/{channel}'
      })
      .input(
        address.extend({
          value: z.unknown(),
          source_locale: scopeSchema
            .optional()
            .describe('The locale translated from; defaults to the fallback of the locale')
        })
      )
      .output(resolvedValueSchema.nullable()),
    markCurrent: oc
      .meta(
        access({
          capability: 'data.edit',
          entity: ['id'],
          locale: 'locale',
          catalog: 'catalog',
          channel: 'channel',
          attribute: 'attribute_id'
        })
      )
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/entities/{id}/values/{attribute_id}/{locale}/{catalog}/{channel}/mark-current',
        description: 'Confirms a translation still holds after its source changed'
      })
      .input(address)
      .output(z.object({ ok: z.boolean() })),
    markReviewed: oc
      .meta(
        access({
          capability: 'data.edit',
          entity: ['id'],
          locale: 'locale',
          catalog: 'catalog',
          channel: 'channel',
          attribute: 'attribute_id'
        })
      )
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/entities/{id}/values/{attribute_id}/{locale}/{catalog}/{channel}/review',
        description:
          'Confirms that the value a variant sets over an inherited one is meant. The mark goes when that value, or the one it replaces, changes'
      })
      .input(address)
      .output(z.object({ ok: z.boolean() })),
    clearReview: oc
      .meta(
        access({
          capability: 'data.edit',
          entity: ['id'],
          locale: 'locale',
          catalog: 'catalog',
          channel: 'channel',
          attribute: 'attribute_id'
        })
      )
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/entities/{id}/values/{attribute_id}/{locale}/{catalog}/{channel}/review',
        description: 'Takes back the confirmation of an override'
      })
      .input(address)
      .output(z.object({ ok: z.boolean() })),
    remove: oc
      .meta(
        access({
          capability: 'data.edit',
          entity: ['id'],
          locale: 'locale',
          catalog: 'catalog',
          channel: 'channel',
          attribute: 'attribute_id'
        })
      )
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/entities/{id}/values/{attribute_id}/{locale}/{catalog}/{channel}'
      })
      .input(address)
      .output(z.object({ ok: z.boolean() }))
  }
};

export type ResolvedValue = z.infer<typeof resolvedValueSchema>;
export type ValueCandidate = z.infer<typeof candidateSchema>;
