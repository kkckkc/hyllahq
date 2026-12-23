import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { scopeSchema, unscoped } from './valuesContract';

/** The longest comment. */
export const COMMENT_MAX_LENGTH = 4000;

/** The most people one comment mentions. */
export const COMMENT_MAX_MENTIONS = 50;

const personSchema = z.object({ id: z.string(), name: z.string() });

export type CommentPerson = z.infer<typeof personSchema>;

export const commentSchema = z.object({
  id: z.string(),
  author: personSchema.nullable(),
  body: z.string(),
  mentions: z.array(personSchema).describe('The people mentioned as `@name` in the body'),
  created_at: z.string()
});

export type Comment = z.infer<typeof commentSchema>;

const valueSchema = z.object({
  value: z.unknown(),
  source: z.string().describe('The source that wrote the value, such as `ui` or `import:erp`')
});

const currentValueSchema = valueSchema.extend({
  from_entity_id: z
    .string()
    .describe('The record that holds the value; an ancestor when inherited'),
  changed: z.boolean().describe('True when the value is not the one the thread was started about'),
  changed_by: personSchema
    .nullable()
    .describe('Who last changed the value after the thread was started; null when unknown'),
  changed_at: z
    .string()
    .nullable()
    .describe('When the value last changed after the thread was started'),
  sits: z
    .object({
      levels: z
        .array(z.string())
        .describe('The names of the levels below the model, named by their axes'),
      level: z
        .number()
        .int()
        .describe('The level the value is set on: 0 for the model, 1 for the first of `levels`'),
      reach: z.number().int().describe('The variants that take the value from the holder')
    })
    .nullable()
    .describe('Where the value sits in the variant tree; null when the record is not in one')
});

export const commentThreadSchema = z
  .object({
    id: z.string(),
    entity_id: z.string(),
    attribute_id: z.string().nullable().describe('Null for a thread on the record itself'),
    locale: scopeSchema,
    catalog: scopeSchema,
    channel: scopeSchema,
    created_by: personSchema.nullable(),
    created_at: z.string(),
    updated_at: z.string(),
    resolved_at: z.string().nullable(),
    resolved_by: personSchema.nullable(),
    value_when_commented: valueSchema
      .nullable()
      .describe(
        'The value the thread was started about; null for a thread on a record, on a field that had no value, and from before this was kept'
      ),
    current_value: currentValueSchema
      .nullable()
      .describe(
        'The value now, as the caller sees it; null when the thread is not on a value or the value is gone'
      ),
    comments: z.array(commentSchema).describe('Oldest first'),
    followers: z
      .array(personSchema)
      .describe('The people who follow the thread and can still see it'),
    following: z.boolean().describe('Whether the caller follows the thread')
  })
  .describe('A discussion of a record, or of one of its values');

export type CommentThread = z.infer<typeof commentThreadSchema>;

export const commentThreadDetailSchema = commentThreadSchema.extend({
  entity_type_id: z.string(),
  record_title: z.string().describe('The first text value of the record; its id when it has none')
});

export type CommentThreadDetail = z.infer<typeof commentThreadDetailSchema>;

export const COMMENT_NOTIFICATION_LEVELS = ['all', 'mentions', 'nothing'] as const;
export const commentNotificationLevelSchema = z
  .enum(COMMENT_NOTIFICATION_LEVELS)
  .describe(
    "How much of a record's comment activity the caller is told about: `all` for every reply in threads they follow and mentions, `mentions` for mentions only, `nothing`"
  );
export type CommentNotificationLevel = z.infer<typeof commentNotificationLevelSchema>;

const workspaceParam = z.object({ workspace: z.string() });
const entityParam = workspaceParam.extend({ entityId: z.string() });
const threadParam = workspaceParam.extend({ threadId: z.string() });

const message = {
  body: z.string().trim().min(1).max(COMMENT_MAX_LENGTH),
  mentions: z
    .array(z.string())
    .max(COMMENT_MAX_MENTIONS)
    .default([])
    .describe('The ids of the people mentioned in the body; see the mentionable operation')
};

const seeing = { capability: 'data.view', session: true } as const;
const ofValue = {
  ...seeing,
  entity: ['entityId'],
  locale: 'locale',
  catalog: 'catalog',
  channel: 'channel',
  attribute: 'attribute_id'
} as const;

/**
 * Comments on records and values. Anyone who can read a record, or a value, can read and write
 * its threads; a thread out of reach is not found. Only people take part, not API tokens.
 */
export const commentsContract = {
  comments: {
    listForEntity: oc
      .meta(access({ ...seeing, entity: ['entityId'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{entityId}/comment-threads',
        description:
          'The threads of a record and of the variants below it that the caller can see, oldest first'
      })
      .input(entityParam)
      .output(z.array(commentThreadSchema)),
    create: oc
      .meta(access(ofValue))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/entities/{entityId}/comment-threads',
        successStatus: 201,
        description: 'Starts a thread on the record, or on a value when an attribute is named'
      })
      .input(
        entityParam.extend({
          attribute_id: z.string().optional(),
          locale: scopeSchema.default(unscoped),
          catalog: scopeSchema.default(unscoped),
          channel: scopeSchema.default(unscoped),
          ...message
        })
      )
      .output(commentThreadSchema),
    mentionable: oc
      .meta(access(ofValue))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{entityId}/mentionable',
        description: 'The people who can see the record or value, and so can be mentioned on it'
      })
      .input(
        entityParam.extend({
          attribute_id: z.string().optional(),
          locale: scopeSchema.default(unscoped)
        })
      )
      .output(z.array(personSchema)),
    get: oc
      .meta(access(seeing))
      .route({ method: 'GET', path: '/workspaces/{workspace}/comment-threads/{threadId}' })
      .input(threadParam)
      .output(commentThreadDetailSchema),
    reply: oc
      .meta(access(seeing))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/comment-threads/{threadId}/comments',
        successStatus: 201,
        description: 'Replies to a thread, reopening it if it was resolved'
      })
      .input(threadParam.extend(message))
      .output(commentThreadSchema),
    follow: oc
      .meta(access(seeing))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/comment-threads/{threadId}/follow',
        description:
          'Follows or unfollows a thread for the caller. Whoever starts a thread, writes in it or is mentioned in it follows it, unless they unfollowed'
      })
      .input(threadParam.extend({ following: z.boolean() }))
      .output(commentThreadSchema),
    getNotificationLevel: oc
      .meta(access({ ...seeing, entity: ['entityId'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{entityId}/comment-notifications',
        description:
          'How much of the comment activity on the record the caller is told about; `all` until they choose'
      })
      .input(entityParam)
      .output(z.object({ level: commentNotificationLevelSchema })),
    setNotificationLevel: oc
      .meta(access({ ...seeing, entity: ['entityId'] }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/entities/{entityId}/comment-notifications',
        description:
          'Chooses how much of the comment activity on the record the caller is told about. Where it is sent, the inbox or email, follows their notification preferences'
      })
      .input(entityParam.extend({ level: commentNotificationLevelSchema }))
      .output(z.object({ level: commentNotificationLevelSchema })),
    setResolved: oc
      .meta(access(seeing))
      .route({ method: 'POST', path: '/workspaces/{workspace}/comment-threads/{threadId}/resolve' })
      .input(threadParam.extend({ resolved: z.boolean() }))
      .output(commentThreadSchema)
  }
};
