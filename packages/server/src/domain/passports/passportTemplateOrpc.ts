import {
  type BatteryTemplateInput,
  passportTemplatesContract
} from '@hyllahq/api-types/passportContract';
import type { ModelImportReport } from '@hyllahq/api-types/modelTransferContract';
import { implement } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { type AuthenticatedEvent, auditContextOf } from '../../middleware/auth';
import type { FileStorage } from '../../storage/fileStorage';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { requireWorkspace } from '../../utils/orpcHelpers';
import { recordAudit } from '../audit/auditService';
import { importModel } from '../modelTransfer/applyModel';
import { exportModel } from '../modelTransfer/exportModel';
import { compileBatteryPassport } from './compileBatteryPassport';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent; storage: FileStorage };

const base = implement(passportTemplatesContract).$context<Context>().use(enforceAccess);

/** Creates the channel and what it needs, or only reports what that would do without a plan hash. */
const importBatteryPassport = async (
  { db, event, storage }: Context,
  { workspace, ...input }: BatteryTemplateInput,
  planHash?: string
): Promise<ModelImportReport & { applied: boolean }> => {
  await requireWorkspace(db, workspace);
  // Read in one transaction, so that the model is of one moment
  const current = await db.core.transaction(tx => exportModel(tx, workspace, { roles: false }));
  const { document, problems } = compileBatteryPassport(current, input);
  if (problems.length > 0) {
    return { changes: [], problems, value_losses: [], notes: [], plan_hash: '', applied: false };
  }
  const { code, label } = input.channel;
  return importModel({
    db,
    event,
    storage,
    workspace,
    document,
    remove: false,
    ...(planHash === undefined ? {} : { apply: { discardValues: false, planHash } }),
    // A model document has no passport settings
    afterApply: async tx => {
      const digital_link = {
        gtin_attribute: input.gtin_attribute,
        batch_attribute: null,
        serial_attribute: null,
        target_template: null
      };
      await tx.passports.setPassport(workspace, {
        channel_code: code,
        public: false,
        ...digital_link
      });
      await recordAudit(tx, auditContextOf(event, workspace), [
        {
          kind: 'channel',
          targetId: code,
          label,
          action: 'update',
          old: { passport: null },
          new: {
            passport: {
              channel: code,
              enabled: true,
              public: false,
              digital_link
            }
          }
        }
      ]);
    }
  });
};

const router = base.router({
  passportTemplates: {
    previewBattery: base.passportTemplates.previewBattery.handler(async ({ input, context }) => {
      const { applied: _applied, ...report } = await importBatteryPassport(context, input);
      return report;
    }),
    applyBattery: base.passportTemplates.applyBattery.handler(
      async ({ input: { plan_hash, ...input }, context }) =>
        importBatteryPassport(context, input, plan_hash)
    )
  }
});

export const createPassportTemplateHandler = (db: DatabaseAdapter, storage: FileStorage) =>
  createOrpcHandler(router, event => ({ db, storage, event: event as AuthenticatedEvent }));
