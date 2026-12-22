import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { modelImportReportSchema } from './modelTransferContract';
import { matchSchema, sourceCodeSchema } from './transfersContract';

/** The most columns a sample may have; more than this makes a poor prompt and a poor model. */
export const MODEL_PROPOSAL_MAX_COLUMNS = 150;

/** The most options a select attribute is proposed with. */
export const MODEL_PROPOSAL_MAX_OPTIONS = 200;

const code = z.string().min(1).max(200);
const label = z.string().min(1).max(200);
const existing = z
  .boolean()
  .describe('Already in the workspace: it is only added to, and its own settings are ignored');

export const modelDraftSchema = z.object({
  entity_types: z
    .array(
      z.object({
        code,
        label,
        existing,
        reference: z.boolean().describe('Records that others point to, such as brands')
      })
    )
    .max(50),
  families: z.array(z.object({ entity_type: code, code, label, existing })).max(200),
  groups: z
    .array(
      z.object({
        code,
        label,
        existing,
        entity_type: code,
        families: z
          .array(code)
          .max(200)
          .describe('The families that include it; none for every family of the type')
      })
    )
    .max(200),
  attributes: z
    .array(
      z.object({
        code,
        label,
        description: z.string().max(2000),
        type: code,
        config: z.record(z.string(), z.unknown()),
        localizable: z.boolean(),
        key_attribute: z.boolean(),
        groups: z.array(code).max(200),
        existing
      })
    )
    .max(500),
  columns: z
    .array(
      z.object({
        column: z.string().min(1),
        attribute: code.nullable().describe('The attribute its cells are values of'),
        locale: z.string().nullable().describe('For a localizable attribute'),
        samples: z.array(z.string()).max(20),
        value_map: z
          .record(z.string(), z.string())
          .nullable()
          .describe('The option code of each value, for a select attribute')
      })
    )
    .max(MODEL_PROPOSAL_MAX_COLUMNS),
  import_source: z
    .object({
      code: sourceCodeSchema,
      name: z.string().min(1).max(200),
      match: matchSchema,
      create: z.object({ entity_type: code, family: code }).nullable()
    })
    .nullable()
    .describe('Saves the columns as the mapping of a new import source')
});

const unmappedColumnSchema = z.object({
  column: z.string(),
  reason: z
    .enum([
      'no_attribute',
      'reference',
      'needs_unit',
      'no_locale',
      'not_in_family',
      'duplicate',
      'values'
    ])
    .describe(
      'no_attribute: no attribute was chosen; reference: the records it names do not exist yet; ' +
        'needs_unit: measurements are imported with their unit in the cell; no_locale: a ' +
        'localizable attribute without a locale; not_in_family: the family of new records does ' +
        'not have the attribute; duplicate: another column gives the same value; ' +
        'values: sampled cells cannot be read as values of the attribute'
    )
});

const reportSchema = modelImportReportSchema.extend({
  unmapped_columns: z
    .array(unmappedColumnSchema)
    .describe('Columns left out of the import source, if one is saved')
});

const workspaceParam = z.object({ workspace: z.string() });

export const modelProposalContract = {
  modelProposals: {
    propose: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/model-proposals',
        description:
          'Asks AI for a data model that fits a sample file (CSV or .xlsx), reusing what the ' +
          'workspace has. Sample values are sent to the AI provider. Stores and changes nothing'
      })
      .input(
        workspaceParam.extend({
          file: z.file(),
          sheet: z.string().min(1).optional().describe('Of a workbook; the first by default'),
          header_row: z.coerce
            .number<number>()
            .int()
            .min(1)
            .max(1000)
            .optional()
            .describe('Of a workbook: the row holding the column names; default 1'),
          instructions: z.string().max(2000).optional()
        })
      )
      .output(
        z.object({
          draft: modelDraftSchema,
          notes: z.array(z.string()).describe('What was left out or done differently, and why'),
          row_count: z.number().int(),
          sheets: z.array(z.string()).nullable().describe('Null for a CSV file'),
          sheet: z.string().nullable(),
          header_row: z.number().int().nullable(),
          model: z.string()
        })
      ),
    preview: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/model-proposals/preview',
        description: 'Reports what creating the proposed model would add. Changes nothing'
      })
      .input(workspaceParam.extend({ draft: modelDraftSchema }))
      .output(reportSchema),
    apply: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/model-proposals/apply',
        description:
          'Adds the proposed model in one transaction. Changes nothing when there are problems, ' +
          'or when the outcome is no longer the one previewed'
      })
      .input(
        workspaceParam.extend({
          draft: modelDraftSchema,
          plan_hash: z.string().describe('From the preview')
        })
      )
      .output(reportSchema.extend({ applied: z.boolean() }))
  }
};

export type ModelDraft = z.infer<typeof modelDraftSchema>;
export type ModelProposalReport = z.infer<typeof reportSchema>;
export type UnmappedColumn = z.infer<typeof unmappedColumnSchema>;
