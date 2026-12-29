import { oc } from '@orpc/contract';
import { access } from './accessMeta';
import { z } from 'zod';

/** A language tag such as `en`, `sv-SE` or `zh-Hant-TW` */
export const localeCodeSchema = z
  .string()
  .max(32)
  .regex(
    /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/,
    'Use a language code such as en or sv-SE: lower case language, then region or script'
  );
const label = z.string().min(1).max(200);

export const localeSchema = z.object({
  workspace: z.string(),
  code: localeCodeSchema,
  label: z.string(),
  fallback_code: localeCodeSchema
    .nullable()
    .describe('The locale tried next when this one has no value'),
  enabled: z.boolean().describe('Switched off locales are no longer offered for editing'),
  review_translations: z
    .boolean()
    .describe(
      'Translations saved in the translation queue are submitted for review instead of applied'
    ),
  is_model_language: z
    .boolean()
    .describe(
      'Whether `label` of entity types, families, attribute groups and attributes is in this ' +
        'locale. Exactly one is, when there are any'
    ),
  created_at: z.string()
});

const workspaceParam = z.object({ workspace: z.string() });
const localeParams = workspaceParam.extend({ locale: localeCodeSchema });
const ok = z.object({ ok: z.boolean() });

/** Anyone signed in can read; changes require an administrator. */
export const localesContract = {
  locales: {
    list: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/locales' })
      .input(workspaceParam)
      .output(z.array(localeSchema)),
    create: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/locales',
        successStatus: 201
      })
      .input(
        workspaceParam.extend({
          code: localeCodeSchema,
          label,
          fallback_code: localeCodeSchema.nullable().default(null),
          review_translations: z.boolean().default(false)
        })
      )
      .output(localeSchema),
    update: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PATCH',
        path: '/workspaces/{workspace}/locales/{locale}',
        description:
          'The code is fixed. A fallback cannot lead back to the locale itself. The model language ' +
          'cannot be switched off'
      })
      .input(
        localeParams.extend({
          label: label.optional(),
          fallback_code: localeCodeSchema.nullable().optional(),
          enabled: z.boolean().optional(),
          review_translations: z.boolean().optional(),
          is_model_language: z
            .literal(true)
            .optional()
            .describe(
              'Makes it the model language in place of the current one. Names translated into it ' +
                'become the `label`, and what was there becomes a translation; other names keep ' +
                'their text'
            )
        })
      )
      .output(localeSchema),
    delete: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/locales/{locale}',
        description:
          'Only a locale that no channel, fallback, value, member grant or localized asset data uses can be deleted. ' +
          'Names translated into it go with it. The model language can only be deleted last'
      })
      .input(localeParams)
      .output(ok)
  }
};

export type Locale = z.infer<typeof localeSchema>;
