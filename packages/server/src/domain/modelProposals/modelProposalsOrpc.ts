import {
  MODEL_PROPOSAL_MAX_COLUMNS,
  type ModelDraft,
  type ModelProposalReport,
  modelProposalContract
} from '@hyllahq/api-types/modelProposalContract';
import { implement, ORPCError } from '@orpc/server';
import type { AppDependencies } from '../../app';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import type { FileStorage } from '../../storage/fileStorage';
import { enforceAccess } from '../../utils/access';
import { createLogger } from '../../utils/logger';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { requireWorkspace } from '../../utils/orpcHelpers';
import { aiDependencies } from '../ai/aiOrpc';
import { type AiDependencies, availableProviders } from '../ai/aiProviders';
import { importModel } from '../modelTransfer/applyModel';
import { exportModel } from '../modelTransfer/exportModel';
import { readTable, tableOf } from '../transfers/uploadedTable';
import { compileDraft } from './compileDraft';
import { draftFromAnswer } from './draftFromAnswer';
import { profileColumns } from './sampleProfile';

const logger = createLogger('model-proposals');

/** A whole model takes longer to write than a value, which the timeout is set for. */
const TIMEOUT_FACTOR = 3;

type Context = AiDependencies & {
  db: DatabaseAdapter;
  maxFileBytes: number;
  event: AuthenticatedEvent;
};

const base = implement(modelProposalContract).$context<Context>().use(enforceAccess);

const badRequest = (message: string) => new ORPCError('BAD_REQUEST', { message });

// Read in one transaction, so that the model is of one moment
const currentModel = (db: DatabaseAdapter, workspace: string) =>
  db.core.transaction(tx => exportModel(tx, workspace, { roles: false }));

/** Adds the draft to the workspace, or only reports what that would do without a plan hash. */
const importDraft = async (
  context: Context,
  workspace: string,
  draft: ModelDraft,
  planHash?: string
): Promise<ModelProposalReport & { applied: boolean }> => {
  const { document, problems, unmapped } = compileDraft(
    await currentModel(context.db, workspace),
    draft
  );
  if (problems.length > 0) {
    return {
      changes: [],
      problems,
      value_losses: [],
      notes: [],
      plan_hash: '',
      unmapped_columns: unmapped,
      applied: false
    };
  }
  const report = await importModel({
    db: context.db,
    event: context.event,
    storage: context.storage,
    workspace,
    document,
    remove: false,
    ...(planHash === undefined ? {} : { apply: { discardValues: false, planHash } })
  });
  return { ...report, unmapped_columns: unmapped };
};

const router = base.router({
  modelProposals: {
    propose: base.modelProposals.propose.handler(async ({ input, context }) => {
      const { workspace, file, sheet, header_row, instructions } = input;
      await requireWorkspace(context.db, workspace);
      if (file.size > context.maxFileBytes) {
        throw badRequest(
          `The file is larger than ${Math.floor(context.maxFileBytes / 1048576)} MB`
        );
      }
      const provider = (await availableProviders(context.db, workspace, context)).find(
        candidate => candidate.proposeModel !== undefined
      );
      if (!provider?.proposeModel) throw badRequest('The AI model is unavailable');

      const bytes = new Uint8Array(await file.arrayBuffer());
      const table = await readTable(bytes, { sheet, headerRow: header_row });
      const { columns, rows } = tableOf(table.records, table.headerAt);
      if (columns.length > MODEL_PROPOSAL_MAX_COLUMNS) {
        throw badRequest(
          `The file has ${columns.length} columns; a model can be suggested for at most ${MODEL_PROPOSAL_MAX_COLUMNS}`
        );
      }
      if (rows.length === 0) throw badRequest('The file has no rows below the column names');

      const profiles = profileColumns(columns, rows);
      const current = await currentModel(context.db, workspace);
      try {
        const { answer, model } = await provider.proposeModel(
          { profiles, rows, current, instructions: instructions?.trim() || null },
          AbortSignal.timeout(context.config.timeoutMs * TIMEOUT_FACTOR)
        );
        return {
          ...draftFromAnswer(answer, profiles, current),
          row_count: rows.length,
          sheets: table.workbook?.sheets ?? null,
          sheet: table.workbook?.sheet ?? null,
          header_row: table.workbook?.header_row ?? null,
          model
        };
      } catch (error) {
        logger.warn('Could not suggest a model', error);
        throw new ORPCError('BAD_GATEWAY', {
          message: 'The AI could not suggest a model for this file',
          cause: error
        });
      }
    }),

    preview: base.modelProposals.preview.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const { applied: _applied, ...report } = await importDraft(
        context,
        input.workspace,
        input.draft
      );
      return report;
    }),

    apply: base.modelProposals.apply.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return importDraft(context, input.workspace, input.draft, input.plan_hash);
    })
  }
});

export const createModelProposalsHandler = (deps: AppDependencies, storage: FileStorage) =>
  createOrpcHandler(router, event => ({
    ...aiDependencies(deps, storage),
    db: deps.db,
    maxFileBytes: deps.config.transfers.maxFileBytes,
    event: event as AuthenticatedEvent
  }));
