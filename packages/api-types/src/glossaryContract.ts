import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { localeCodeSchema } from './localesContract';

/** The longest term or translation of one in the glossary. */
export const MAX_GLOSSARY_TERM_LENGTH = 200;

/** The largest CSV file the glossary takes, in characters. */
export const MAX_GLOSSARY_CSV_LENGTH = 1_000_000;

const termText = z.string().trim().min(1).max(MAX_GLOSSARY_TERM_LENGTH);
const glossaryLocale = z
  .union([localeCodeSchema, z.literal('')])
  .describe("The language translated into; '' for every language, only for terms not to translate");

export const glossaryTermSchema = z.object({
  id: z.string(),
  locale: glossaryLocale,
  term: z.string().describe('The term as written in the source language'),
  translation: z
    .string()
    .nullable()
    .describe('The preferred translation; null for a term that is not translated'),
  updated_at: z.string()
});

export type GlossaryTerm = z.infer<typeof glossaryTermSchema>;

const workspaceParam = z.object({ workspace: z.string() });
const termParams = workspaceParam.extend({ id: z.string() });
const termInput = {
  locale: glossaryLocale,
  term: termText,
  translation: termText.nullable()
};

/** Preferred terms and terms not to translate, per language translated into. */
export const glossaryContract = {
  glossary: {
    list: oc
      .meta(access({ capability: 'data.edit' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/glossary' })
      .input(workspaceParam)
      .output(z.array(glossaryTermSchema)),
    create: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({ method: 'POST', path: '/workspaces/{workspace}/glossary', successStatus: 201 })
      .input(workspaceParam.extend(termInput))
      .output(glossaryTermSchema),
    update: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({ method: 'PATCH', path: '/workspaces/{workspace}/glossary/{id}' })
      .input(termParams.extend(termInput))
      .output(glossaryTermSchema),
    delete: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({ method: 'DELETE', path: '/workspaces/{workspace}/glossary/{id}' })
      .input(termParams)
      .output(z.object({ ok: z.boolean() })),
    import: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/glossary/import',
        description:
          'Adds and changes terms from CSV with the columns locale, term and translation; an ' +
          'empty translation means the term is not translated. Terms not in the file are kept. ' +
          'Nothing is written when a row has an error'
      })
      .input(workspaceParam.extend({ csv: z.string().max(MAX_GLOSSARY_CSV_LENGTH) }))
      .output(
        z.object({
          created: z.number().int(),
          updated: z.number().int(),
          errors: z
            .array(z.object({ row: z.number().int(), message: z.string() }))
            .describe('At most 100')
        })
      ),
    export: oc
      .meta(access({ capability: 'data.edit' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/glossary/export',
        description: 'The whole glossary as CSV, in the form import takes'
      })
      .input(workspaceParam)
      .output(z.object({ csv: z.string() }))
  }
};
