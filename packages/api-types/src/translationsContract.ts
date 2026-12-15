import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { localeCodeSchema } from './localesContract';
import { scopeSchema } from './valuesContract';

export const TRANSLATION_QUEUE_STATUSES = ['todo', 'missing', 'outdated', 'in_review'] as const;
export const translationQueueStatusSchema = z.enum(TRANSLATION_QUEUE_STATUSES);
export type TranslationQueueStatus = z.infer<typeof translationQueueStatusSchema>;

const countsSchema = z.object({
  total: z.number().int().describe('Text values to translate into the locale, translated or not'),
  missing: z.number().int().describe('Not translated yet, and not in review'),
  outdated: z.number().int().describe('Translated before the source changed, and not in review'),
  in_review: z
    .number()
    .int()
    .describe('Missing or outdated, with a translation waiting for approval')
});

export const translationLanguageSchema = countsSchema.extend({
  locale: localeCodeSchema,
  label: z.string(),
  source_locale: localeCodeSchema.describe(
    'The locale translated from: the fallback of the locale'
  ),
  review_translations: z
    .boolean()
    .describe('Translations saved in the queue are submitted for review instead of applied')
});

export type TranslationLanguage = z.infer<typeof translationLanguageSchema>;

export const translationItemSchema = z.object({
  entity: z.object({
    id: z.string(),
    entity_type_id: z.string(),
    title: z.string().describe('The first text value of the record; its id when it has none')
  }),
  attribute: z.object({
    id: z.string(),
    code: z.string(),
    label: z.string(),
    type: z.enum(['text', 'rich_text']),
    max_length: z.number().int().nullable().describe('The most characters the value may have')
  }),
  channel: scopeSchema,
  status: z.enum(['missing', 'outdated']),
  source: z.object({
    locale: localeCodeSchema,
    value: z.unknown().describe('The source as it is now; null when it has been removed')
  }),
  previous_source: z
    .object({ value: z.unknown() })
    .nullable()
    .describe('For an outdated translation, the source it was translated from'),
  translation: z
    .unknown()
    .describe("The record's own value in the locale now; null when there is none"),
  change_request_id: z
    .string()
    .nullable()
    .describe('The pending change request with a translation for the value, if there is one')
});

export type TranslationItem = z.infer<typeof translationItemSchema>;

const workspaceParam = z.object({ workspace: z.string() });
const localeParams = workspaceParam.extend({ locale: localeCodeSchema });

/**
 * Work through translations one language at a time. A language can be translated when it has a
 * fallback locale to translate from; only text and rich text values are translated here.
 */
export const translationsContract = {
  translations: {
    summary: oc
      .meta(access({ capability: 'data.edit' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/translations',
        description:
          'The languages the caller can translate into, each with how much is left to do in the ' +
          'records and attributes they may edit'
      })
      .input(workspaceParam)
      .output(z.array(translationLanguageSchema)),
    queue: oc
      .meta(access({ capability: 'data.edit' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/translations/{locale}/queue',
        description:
          'Values to translate into the locale, by record and attribute: todo lists the missing ' +
          'and outdated ones that are not in review'
      })
      .input(
        localeParams.extend({
          status: translationQueueStatusSchema.default('todo'),
          entity_type_id: z.string().optional(),
          cursor: z.string().optional().describe('next_cursor of the page before'),
          limit: z.coerce.number().int().min(1).max(100).default(50)
        })
      )
      .output(
        z.object({
          items: z.array(translationItemSchema),
          next_cursor: z.string().nullable().describe('Null on the last page')
        })
      ),
    save: oc
      .meta(
        access({
          capability: 'data.edit',
          entity: ['entity_id'],
          locale: 'locale',
          attribute: 'attribute_id'
        })
      )
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/translations/{locale}/save',
        description:
          'Saves a translation from the source locale. When the locale requires review it is ' +
          'submitted to the approvers as a change request instead, and the record stays as it is'
      })
      .input(
        localeParams.extend({
          entity_id: z.string(),
          attribute_id: z.string(),
          channel: scopeSchema,
          value: z.unknown()
        })
      )
      .output(
        z.object({
          result: z.enum(['applied', 'submitted']),
          change_request_id: z.string().nullable()
        })
      )
  }
};
