import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { localeCodeSchema } from './localesContract';
import { scopeSchema, unscoped } from './valuesContract';

export const TRANSLATION_QUEUE_STATUSES = [
  'todo',
  'missing',
  'outdated',
  'in_review',
  'at_service'
] as const;
export const translationQueueStatusSchema = z.enum(TRANSLATION_QUEUE_STATUSES);
export type TranslationQueueStatus = z.infer<typeof translationQueueStatusSchema>;

const countsSchema = z.object({
  total: z.number().int().describe('Text values to translate into the locale, translated or not'),
  missing: z.number().int().describe('Not translated yet, and not in review'),
  outdated: z.number().int().describe('Translated before the source changed, and not in review'),
  in_review: z
    .number()
    .int()
    .describe('Missing or outdated, with a translation waiting for approval'),
  at_service: z
    .number()
    .int()
    .describe('Missing or outdated, sent to a translation service that has not returned it')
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
  catalog: scopeSchema,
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

/** A glossary term found in a source text. */
export const glossaryHitSchema = z.object({
  term: z.string(),
  translation: z.string().nullable().describe('Null for a term that is not translated')
});

export type GlossaryHit = z.infer<typeof glossaryHitSchema>;

export const translationMatchSchema = z.object({
  score: z
    .number()
    .int()
    .describe('How alike the sources are, in percent; 100 only when they are identical'),
  source: z.string().describe('The source that was translated before'),
  target: z.string().describe('Its translation'),
  origin: z.string().describe('The source that wrote the translation, such as ui or import:erp'),
  entity: z
    .object({ id: z.string(), entity_type_id: z.string(), title: z.string() })
    .nullable()
    .describe('The record it was translated on; null when that record is gone'),
  attribute_label: z.string().nullable()
});

export type TranslationMatch = z.infer<typeof translationMatchSchema>;

export const translationAssistanceSchema = z.object({
  glossary: z.array(glossaryHitSchema).describe('In the order they appear in the source'),
  matches: z.array(translationMatchSchema).describe('Best first, at most 3')
});

export type TranslationAssistance = z.infer<typeof translationAssistanceSchema>;

const workspaceParam = z.object({ workspace: z.string() });
const localeParams = workspaceParam.extend({ locale: localeCodeSchema });
const jobParams = workspaceParam.extend({ id: z.string() });

/** The most values one job to a translation service takes. */
export const MAX_TRANSLATION_JOB_VALUES = 5000;

/** The built-in service that translates with the AI model of the workspace. */
export const AI_TRANSLATION_SERVICE = 'ai';

/** The most values one job to the AI model takes. */
export const MAX_AI_TRANSLATION_JOB_VALUES = 500;

export const translationServiceSchema = z.object({
  code: z.string().describe('The code of the service: `ai`, or `<plugin>.<code>`'),
  label: z.string()
});

export const TRANSLATION_JOB_STATUSES = [
  'sending',
  'in_progress',
  'completed',
  'failed',
  'cancelled'
] as const;
export const translationJobStatusSchema = z.enum(TRANSLATION_JOB_STATUSES);
export type TranslationJobStatus = z.infer<typeof translationJobStatusSchema>;

const personSchema = z.object({ id: z.string(), name: z.string() }).nullable();

export const translationJobSchema = z.object({
  id: z.string(),
  service: z.string(),
  service_label: z
    .string()
    .nullable()
    .describe('The label of the service; null when its plugin is no longer installed'),
  name: z.string(),
  locale: localeCodeSchema,
  source_locale: localeCodeSchema,
  status: translationJobStatusSchema.describe(
    'sending: being sent to the service; in_progress: the service is translating; completed, ' +
      'failed or cancelled: done, with what was returned until then kept'
  ),
  external_id: z.string().nullable().describe('The id the service knows the job by'),
  message: z.string().nullable().describe('What the service said last, such as why it failed'),
  created_by: personSchema,
  created_at: z.string(),
  updated_at: z.string(),
  completed_at: z.string().nullable(),
  items: z
    .object({
      total: z.number().int(),
      sent: z.number().int().describe('Not returned yet'),
      applied: z.number().int().describe('Returned and written to the record'),
      submitted: z.number().int().describe('Returned and submitted for review'),
      failed: z.number().int().describe('Not written, see failed_items of the job'),
      cancelled: z.number().int().describe('Not returned before the job was cancelled')
    })
    .describe('The values of the job by where they stand')
});

export type TranslationJob = z.infer<typeof translationJobSchema>;

export const translationJobDetailSchema = translationJobSchema.extend({
  failed_items: z
    .array(
      z.object({
        entity_id: z.string(),
        attribute_id: z.string(),
        catalog: scopeSchema,
        channel: scopeSchema,
        error: z.string().nullable()
      })
    )
    .describe('Values that could not be written, at most 100')
});

export type TranslationJobDetail = z.infer<typeof translationJobDetailSchema>;

export const translationProvenanceSchema = z
  .object({
    job_id: z.string(),
    job_name: z.string(),
    service: z.string(),
    service_label: z.string().nullable(),
    external_id: z.string().nullable(),
    requested_by: personSchema.describe('Who sent the job'),
    returned_at: z.string(),
    status: z
      .enum(['applied', 'submitted'])
      .describe('Written to the record, or submitted for review as a change request'),
    change_request_id: z.string().nullable(),
    source_locale: localeCodeSchema,
    source_value: z.unknown().describe('The source as it was sent'),
    details: z
      .record(z.string(), z.unknown())
      .nullable()
      .describe('What the service told about the translation, such as the translator or engine')
  })
  .describe('Where a translation returned by a translation service came from');

export type TranslationProvenance = z.infer<typeof translationProvenanceSchema>;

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
          catalog: 'catalog',
          channel: 'channel',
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
          catalog: scopeSchema.default(unscoped),
          channel: scopeSchema,
          value: z.unknown()
        })
      )
      .output(
        z.object({
          result: z.enum(['applied', 'submitted']),
          change_request_id: z.string().nullable()
        })
      ),
    assistance: oc
      .meta(
        access({
          capability: 'data.edit',
          entity: ['entity_id'],
          locale: 'locale',
          catalog: 'catalog',
          channel: 'channel',
          attribute: 'attribute_id'
        })
      )
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/translations/{locale}/assistance',
        description:
          'What helps translating a value: the glossary terms in its source and earlier ' +
          'translations of similar texts'
      })
      .input(
        localeParams.extend({
          entity_id: z.string(),
          attribute_id: z.string(),
          catalog: scopeSchema.default(unscoped),
          channel: scopeSchema
        })
      )
      .output(translationAssistanceSchema),
    suggest: oc
      .meta(
        access({
          capability: 'data.edit',
          entity: ['entity_id'],
          locale: 'locale',
          catalog: 'catalog',
          channel: 'channel',
          attribute: 'attribute_id'
        })
      )
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/translations/{locale}/suggest',
        description:
          'Translates one value now with a sandboxed translation service, for the editor to ' +
          'accept or change. Nothing is saved. The service is given the glossary terms and ' +
          'earlier translations the caller may read'
      })
      .input(
        localeParams.extend({
          service: z.string().describe('A sandboxed service: `sandbox.<code>`'),
          entity_id: z.string(),
          attribute_id: z.string(),
          catalog: scopeSchema.default(unscoped),
          channel: scopeSchema
        })
      )
      .output(
        z.object({
          value: z.string(),
          service_label: z.string(),
          details: z.record(z.string(), z.unknown()).nullable()
        })
      ),
    services: oc
      .meta(access({ capability: 'data.edit' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/translations/services',
        description:
          'The translation services values can be sent to: `ai` when the workspace has an AI ' +
          'model, those that plugins add and the sandboxed ones installed in the workspace ' +
          '(`sandbox.<code>`)'
      })
      .input(workspaceParam)
      .output(z.array(translationServiceSchema)),
    sendJob: oc
      .meta(access({ capability: 'data.edit', locale: 'locale' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/translations/{locale}/jobs',
        description:
          'Sends values to translate into the locale to a translation service, as one job. ' +
          `Without items, every missing and outdated value the caller may edit is sent (at most ${MAX_TRANSLATION_JOB_VALUES}); ` +
          'values already at a service or in review are left out. The job server sends the job ' +
          'and then checks it regularly, writing translations as they are returned. The `ai` ' +
          `service takes at most ${MAX_AI_TRANSLATION_JOB_VALUES} values, translates them in the job itself ` +
          'and always submits them for approval, as one change request per record'
      })
      .input(
        localeParams.extend({
          service: z.string(),
          name: z.string().trim().min(1).max(200).optional(),
          entity_type_id: z.string().optional(),
          items: z
            .array(
              z.object({
                entity_id: z.string(),
                attribute_id: z.string(),
                catalog: scopeSchema.default(unscoped),
                channel: scopeSchema
              })
            )
            .min(1)
            .max(MAX_TRANSLATION_JOB_VALUES)
            .optional()
            .describe('Only these values, each of which must be missing or outdated')
        })
      )
      .output(translationJobSchema),
    jobs: oc
      .meta(access({ capability: 'data.edit' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/translations/jobs',
        description: 'Jobs sent to translation services, newest first'
      })
      .input(
        workspaceParam.extend({
          locale: localeCodeSchema.optional(),
          cursor: z.string().optional().describe('next_cursor of the page before'),
          limit: z.coerce.number().int().min(1).max(100).default(20)
        })
      )
      .output(
        z.object({
          items: z.array(translationJobSchema),
          next_cursor: z.string().nullable().describe('Null on the last page')
        })
      ),
    job: oc
      .meta(access({ capability: 'data.edit' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/translations/jobs/{id}' })
      .input(jobParams)
      .output(translationJobDetailSchema),
    checkJob: oc
      .meta(access({ capability: 'data.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/translations/jobs/{id}/check',
        description: 'Asks the service for the job now instead of at the next regular check'
      })
      .input(jobParams)
      .output(translationJobSchema),
    cancelJob: oc
      .meta(access({ capability: 'data.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/translations/jobs/{id}/cancel',
        description:
          'Stops a job that is not done. Translations returned until then are kept; the values ' +
          'not returned go back to the queue'
      })
      .input(jobParams)
      .output(translationJobSchema),
    provenance: oc
      .meta(access({ capability: 'data.view', entity: ['entity_id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/translations/provenance',
        description:
          'Where the latest translation a service returned for a value came from; 404 when no ' +
          'service returned one'
      })
      .input(
        workspaceParam.extend({
          entity_id: z.string(),
          attribute_id: z.string(),
          locale: localeCodeSchema,
          catalog: scopeSchema.default(unscoped),
          channel: scopeSchema
        })
      )
      .output(translationProvenanceSchema)
  }
};
