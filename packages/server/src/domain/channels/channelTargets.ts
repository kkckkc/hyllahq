import type { DatabaseAdapter } from '../../db/database';
import { type AuditContext, recordAudit } from '../audit/auditService';
import type { DeliveryTargetDb } from '../deliveries/db/deliveriesDatabase';
import { layoutOf } from '../deliveries/fastPathPlan';
import { renamedFields, withRenamedFields } from '../deliveries/fieldRenames';
import type { ChannelDb } from '../locales/db/localesDatabase';

const namingFields = ({
  output_template,
  validation_rules,
  amazon,
  fast_path
}: DeliveryTargetDb) => ({ output_template, validation_rules, amazon, fast_path });

/**
 * Has the delivery targets of a channel follow its fields when they get other names, so that their
 * columns, rules and price and stock updates go on using them. Called in the transaction that
 * changes the channel.
 */
export const followRenamedFields = async (
  tx: DatabaseAdapter,
  audit: AuditContext,
  before: ChannelDb,
  after: ChannelDb
) => {
  const renames = renamedFields(before, after);
  if (renames.size === 0) return;
  const { workspace_id: workspace, code } = after;
  for (const { id } of await tx.deliveries.listTargets(workspace, code)) {
    const target = await tx.deliveries.getTarget(workspace, code, id, true);
    if (target === null) continue;
    const updated = withRenamedFields(target, renames, after);
    const [old, now] = [namingFields(target), namingFields(updated)];
    const changed = JSON.stringify(old) !== JSON.stringify(now);
    await tx.deliveries.updateTarget(changed ? { ...updated, updated_at: new Date() } : updated);
    if (!changed) continue;
    // It is sent the same as before, so neither what it holds nor its price updates start over
    const [from, to] = [layoutOf(target), layoutOf(updated)];
    if (from !== to) {
      await tx.listings.changeLayout(id, from, to);
      const baseline = await tx.deliveries.getBaseline(id);
      if (baseline?.layout === from) await tx.deliveries.saveBaseline({ ...baseline, layout: to });
    }
    await recordAudit(tx, audit, [
      { kind: 'delivery_target', targetId: id, label: target.name, action: 'update', old, new: now }
    ]);
  }
};
