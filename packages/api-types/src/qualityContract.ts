import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { criterionKinds } from './quality';

const criterionBase = {
  weight: z.number().int().min(1).max(100).describe('How much it counts against the others'),
  channel: z.string().nullable().describe('Null to judge every channel')
};

const emptyConfig = z.object({});

export const textLengthConfigSchema = z
  .object({
    attribute_id: z.string(),
    min: z.number().int().min(1).optional(),
    max: z.number().int().min(1).optional(),
    unit: z.enum(['characters', 'words'])
  })
  .refine(config => config.min !== undefined || config.max !== undefined, {
    message: 'Set a minimum or a maximum'
  })
  .refine(config => (config.min ?? 0) <= (config.max ?? Number.POSITIVE_INFINITY), {
    message: 'The minimum cannot be above the maximum'
  });

export const imageCountConfigSchema = z.object({
  min: z.number().int().min(1),
  role_code: z.string().optional().describe('Count only images in this role')
});

export const qualitySettingsSchema = z.object({
  spell_checker: z
    .string()
    .nullable()
    .describe('Null to use the checker the server is set up with'),
  default_spell_checker: z
    .string()
    .describe("The checker of the server; 'none' when there is none"),
  options: z
    .array(z.object({ code: z.string(), label: z.string() }))
    .describe('The `sandbox.<installation>` checkers of the workspace that can be chosen')
});

export const spellingConfigSchema = z.object({
  attribute_ids: z.array(z.string()).describe('Empty for every localizable text attribute')
});

const criterionSchemaWith = <Extra extends z.ZodRawShape>(extra: Extra) => {
  const base = { ...criterionBase, ...extra };
  return z.discriminatedUnion('kind', [
    z.object({ ...base, kind: z.literal('completeness'), config: emptyConfig }),
    z.object({ ...base, kind: z.literal('text_length'), config: textLengthConfigSchema }),
    z.object({ ...base, kind: z.literal('image_count'), config: imageCountConfigSchema }),
    z.object({ ...base, kind: z.literal('asset_requirements'), config: emptyConfig }),
    z.object({ ...base, kind: z.literal('spelling'), config: spellingConfigSchema }),
    z.object({ ...base, kind: z.literal('rule_warnings'), config: emptyConfig }),
    z.object({ ...base, kind: z.literal('translations_current'), config: emptyConfig })
  ]);
};

export const criterionInputSchema = criterionSchemaWith({});
const criterionSchema = criterionSchemaWith({ id: z.string(), entity_type_id: z.string() });

const spellingWordSchema = z.object({ word: z.string(), suggestions: z.array(z.string()) });

const criterionResultSchema = z.object({
  criterion_id: z.string(),
  kind: z.enum(criterionKinds),
  weight: z.number().int(),
  status: z
    .enum(['evaluated', 'not_applicable', 'unsupported', 'unavailable'])
    .describe(
      '`unsupported` when the spell checker does not know the language, `unavailable` when it ' +
        'could not be reached. Only `evaluated` criteria count towards the score'
    ),
  fraction: z.number().nullable().describe('The share that passed, from 0 to 1'),
  attribute_ids: z.array(z.string()).describe('The attributes that did not pass'),
  skipped: z
    .array(z.object({ attribute_id: z.string(), reason: z.enum(['too_long']) }))
    .optional()
    .describe(
      'Texts the spell checker refused, such as for being too long, which are left out of the fraction'
    )
});

const cellSchema = z.object({
  channel: z.string(),
  locale: z.string().describe("'' when the channel has no enabled locale"),
  score: z.number().int().nullable().describe('Null when no criterion could be judged'),
  criteria: z.array(criterionResultSchema),
  spelling: z.array(z.object({ attribute_id: z.string(), words: z.array(spellingWordSchema) }))
});

const ignoredWordSchema = z.object({
  id: z.string(),
  locale: z.string().describe("'' for every locale"),
  word: z.string()
});

const workspaceParam = z.object({ workspace: z.string() });

export const qualityContract = {
  quality: {
    listCriteria: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entity-types/{entity_type_id}/quality-criteria'
      })
      .input(workspaceParam.extend({ entity_type_id: z.string() }))
      .output(z.array(criterionSchema)),
    createCriterion: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/entity-types/{entity_type_id}/quality-criteria'
      })
      .input(workspaceParam.extend({ entity_type_id: z.string(), criterion: criterionInputSchema }))
      .output(criterionSchema),
    updateCriterion: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({ method: 'PUT', path: '/workspaces/{workspace}/quality-criteria/{id}' })
      .input(workspaceParam.extend({ id: z.string(), criterion: criterionInputSchema }))
      .output(criterionSchema),
    deleteCriterion: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({ method: 'DELETE', path: '/workspaces/{workspace}/quality-criteria/{id}' })
      .input(workspaceParam.extend({ id: z.string() }))
      .output(z.object({ success: z.literal(true) })),
    get: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}/quality',
        description:
          'The quality score of an entity for each channel and locale, with the result of every criterion and the misspelled words. Scores are computed in the background'
      })
      .input(workspaceParam.extend({ id: z.string() }))
      .output(
        z.object({
          spell_checker: z.string().describe("'none' when spelling is not checked"),
          pending: z.boolean().describe('True while the entity is waiting to be scored again'),
          cells: z.array(cellSchema)
        })
      ),
    overview: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/quality',
        description: 'Average quality by channel and locale, optionally for one entity type'
      })
      .input(workspaceParam.extend({ entity_type_id: z.string().optional() }))
      .output(
        z.object({
          cells: z.array(
            z.object({
              channel: z.string(),
              locale: z.string(),
              entities: z.number().int().describe('Entities with a score'),
              below: z.number().int().describe('Entities with a score under 100'),
              score: z.number().int().describe('Average, as a whole percentage')
            })
          )
        })
      ),
    lowest: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/quality/lowest',
        description: 'The entities with the lowest quality at a channel and locale'
      })
      .input(
        workspaceParam.extend({
          channel: z.string(),
          locale: z.string(),
          entity_type_id: z.string().optional(),
          limit: z.coerce.number().int().min(1).max(100).default(20)
        })
      )
      .output(
        z.object({
          items: z.array(
            z.object({
              entity_id: z.string(),
              entity_type_id: z.string(),
              title: z.string().nullable(),
              score: z.number().int()
            })
          )
        })
      ),
    listIgnoredWords: oc
      .meta(access({ capability: 'data.view' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/quality/ignored-words' })
      .input(workspaceParam)
      .output(z.array(ignoredWordSchema)),
    addIgnoredWord: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/quality/ignored-words',
        description: 'Stops a word, such as a brand name, being reported as misspelled'
      })
      .input(
        workspaceParam.extend({
          word: z.string().trim().min(1).max(100),
          locale: z.string().default('').describe("'' for every locale")
        })
      )
      .output(ignoredWordSchema),
    removeIgnoredWord: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({ method: 'DELETE', path: '/workspaces/{workspace}/quality/ignored-words/{id}' })
      .input(workspaceParam.extend({ id: z.string() }))
      .output(z.object({ success: z.literal(true) })),
    getSettings: oc
      .meta(access({ capability: 'data.view' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/quality/settings' })
      .input(workspaceParam)
      .output(qualitySettingsSchema),
    updateSettings: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/quality/settings',
        description:
          'Chooses the spell checker of the workspace and queues every entity to be scored again'
      })
      .input(workspaceParam.extend({ spell_checker: z.string().nullable() }))
      .output(qualitySettingsSchema),
    recheck: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/quality/recheck',
        description:
          'Queues every entity to be scored again, for example after changing the spell checker'
      })
      .input(workspaceParam)
      .output(z.object({ success: z.literal(true) }))
  }
};

export type QualityCriterionInput = z.infer<typeof criterionInputSchema>;
export type QualityCriterion = z.infer<typeof criterionSchema>;
export type QualityCell = z.infer<typeof cellSchema>;
export type QualityCriterionResult = z.infer<typeof criterionResultSchema>;
export type IgnoredWord = z.infer<typeof ignoredWordSchema>;
