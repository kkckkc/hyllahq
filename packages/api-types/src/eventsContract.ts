import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { historyKindSchema } from './historyContract';

/**
 * What an event is about, for subscribing: the records themselves (fields, catalogs, relations,
 * categories, identifiers), their values, or the configuration of the workspace.
 */
export const EVENT_TOPICS = ['records', 'values', 'configuration'] as const;
export const eventTopicSchema = z.enum(EVENT_TOPICS);
export type EventTopic = z.infer<typeof eventTopicSchema>;

export const eventChangeSchema = z.object({
  kind: z.union([historyKindSchema, z.literal('definition')]),
  target_key: z
    .string()
    .describe(
      'What changed: a field name, attribute|locale|catalog|channel|source, or the definition id'
    ),
  old_value: z.unknown().describe('Null when the target did not exist before'),
  new_value: z.unknown().describe('Null when the target no longer exists'),
  attribute: z.string().optional().describe('For a value: the id of its attribute'),
  locale: z.string().optional().describe('For a value: its locale, * when not localized'),
  catalog: z.string().optional().describe('For a value: its catalog, * when not scoped'),
  channel: z.string().optional().describe('For a value: its channel, * when not scoped'),
  value_source: z.string().optional().describe('For a value: the source that holds it')
});

export type EventChange = z.infer<typeof eventChangeSchema>;

export const changeEventSchema = z.object({
  id: z
    .string()
    .describe('Unique and stable: <sequence>.<n>. A webhook can deliver an event again'),
  sequence: z
    .number()
    .int()
    .describe('The change set, per workspace, in commit order; the position to resume after'),
  topic: eventTopicSchema,
  type: z
    .string()
    .describe(
      'record.created, record.updated, record.deleted, record.values_changed, or <kind>.<action> for configuration, such as attribute.updated'
    ),
  occurred_at: z.string(),
  actor: z.string().nullable(),
  token: z.string().nullable().describe('The API token the change was made through'),
  job: z.string().nullable().describe('The job run that made the change, such as an import'),
  source: z.string(),
  message: z.string().nullable(),
  subject: z.object({
    kind: z.string().describe('record, or the kind of definition such as attribute or channel'),
    id: z.string(),
    label: z.string().nullable()
  }),
  changes: z.array(eventChangeSchema)
});

export type ChangeEvent = z.infer<typeof changeEventSchema>;

const workspaceParam = z.object({ workspace: z.string() });

export const eventPageSchema = z.object({
  events: z.array(changeEventSchema),
  position: z
    .number()
    .int()
    .describe('Pass as `after` to continue. It moves on even when nothing in a page was for you'),
  head: z.number().int().describe('The latest position of the workspace'),
  has_more: z.boolean()
});

export type EventPage = z.infer<typeof eventPageSchema>;

/**
 * The change feed: what changed in a workspace, in order, from a position a consumer remembers.
 * Events the caller may not see are left out, and value changes are narrowed to what it may read.
 */
export const eventsContract = {
  events: {
    list: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/events',
        description:
          'Events after a position, oldest first. A page holds whole change sets, so a position is never in the middle of one. Record and value events need data.view. Alt-text changes are limited to locales the caller can read on the record.'
      })
      .input(
        workspaceParam.extend({
          after: z.coerce.number().int().min(0).default(0),
          limit: z.coerce
            .number()
            .int()
            .min(1)
            .max(1000)
            .default(100)
            .describe('The most change sets to read')
        })
      )
      .output(eventPageSchema),
    head: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/events/head',
        description: 'The latest position, to follow only what changes from now on'
      })
      .input(workspaceParam)
      .output(z.object({ position: z.number().int() }))
  }
};
