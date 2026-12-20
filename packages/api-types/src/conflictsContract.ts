import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { provenanceSchema, scopeSchema } from './valuesContract';

export const conflictStatuses = [
  'open',
  'accepted',
  'rejected',
  'dismissed',
  'superseded'
] as const;

export type ConflictStatus = (typeof conflictStatuses)[number];

export const conflictResolutions = ['accept', 'reject', 'dismiss'] as const;

export type ConflictResolution = (typeof conflictResolutions)[number];

export const conflictSchema = z
  .object({
    id: z.string(),
    entity: z.object({
      id: z.string(),
      entity_type_id: z.string(),
      title: z.string().describe('The first text value of the record; its id when it has none')
    }),
    attribute: z.object({
      id: z.string(),
      code: z.string(),
      label: z.string()
    }),
    locale: scopeSchema,
    catalog: scopeSchema,
    channel: scopeSchema,
    source: z.string().describe('The upstream source whose change hit the value set by hand'),
    manual_value: z.unknown().describe('The value set by hand'),
    upstream_value: z.unknown().describe('The value the upstream source wrote'),
    revision: z
      .string()
      .describe('Changes when either value does; sent back to resolve what was reviewed'),
    manual_provenance: provenanceSchema.nullable(),
    upstream_provenance: provenanceSchema.nullable(),
    job: z.string().nullable().describe('The job run that wrote the upstream value'),
    status: z
      .enum(conflictStatuses)
      .describe(
        'open: to review; accepted: the upstream value was taken; rejected: the value set by ' +
          'hand was kept; dismissed: both were kept for precedence to decide; superseded: a ' +
          'later change made it moot'
      ),
    resolved_by: z.object({ id: z.string(), name: z.string() }).nullable(),
    resolved_at: z.string().nullable(),
    created_at: z.string(),
    updated_at: z.string()
  })
  .describe('An upstream change that hit a value set by hand');

export type ValueConflict = z.infer<typeof conflictSchema>;

const workspaceParam = z.object({ workspace: z.string() });

const filters = {
  status: z.enum(conflictStatuses).default('open'),
  entity_id: z.string().optional(),
  attribute_id: z.string().optional(),
  source: z.string().optional(),
  job: z.string().optional().describe('Only conflicts raised by this job run')
};

/**
 * Upstream changes that collide with values set by hand. Both values are kept; a conflict stays
 * open until someone accepts the upstream value, keeps the one set by hand, or dismisses it.
 */
export const conflictsContract = {
  conflicts: {
    list: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/conflicts',
        description: 'Conflicts on values the caller can read, most recently changed first'
      })
      .input(
        workspaceParam.extend({
          ...filters,
          limit: z.coerce.number().int().min(1).max(100).default(50),
          offset: z.coerce.number().int().min(0).default(0)
        })
      )
      .output(z.object({ items: z.array(conflictSchema), total: z.number().int() })),
    count: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/conflicts/count',
        description: 'How many open conflicts the caller can read'
      })
      .input(workspaceParam.extend({ job: filters.job }))
      .output(z.object({ open: z.number().int() })),
    resolve: oc
      .meta(access({ capability: 'data.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/conflicts/{id}/resolve',
        description:
          'accept takes the upstream value and sets the value set by hand aside; reject keeps ' +
          'the value set by hand and rejects the upstream value, which stays rejected until the ' +
          'source sends another; dismiss keeps both and leaves it to precedence. accept is refused, ' +
          'changing nothing, when the record would then show another value than the upstream one. ' +
          'Answers 409 then, when the conflict is closed, or when either value has changed since the ' +
          'revision sent'
      })
      .input(
        workspaceParam.extend({
          id: z.string(),
          resolution: z.enum(conflictResolutions),
          revision: z.string().describe('The revision of the conflict as reviewed')
        })
      )
      .output(conflictSchema)
  }
};
