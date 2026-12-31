import type { DatabaseAdapter } from '../../db/database';
import { type AuditContext, recordAudit } from '../audit/auditService';
import type { DeliveryTargetDb } from '../deliveries/db/deliveriesDatabase';
import { isAutomaticFile, layoutOf } from '../deliveries/fastPathPlan';
import { renamedFields, withRenamedFields } from '../deliveries/fieldRenames';
import type { ChannelDb } from '../locales/db/localesDatabase';
import { fieldNamesOf } from './fieldNames';

const namingFields = ({
  output_template,
  validation_rules,
  amazon,
  fast_path
}: DeliveryTargetDb) => ({ output_template, validation_rules, amazon, fast_path });

/**
 * Has everything sent again to the targets whose files name an attribute by its code, when that name
 * is another now as the channel gave it to something else or no longer does. What they hold is kept
 * by the id of the attribute, so it does not tell.
 */
const resendRenamedCodes = async (tx: DatabaseAdapter, before: ChannelDb, after: ChannelDb) => {
  const { workspace_id: workspace, code } = after;
  const attributes = await tx.attributes.listAttributes(workspace, true);
  const [had, has] = [fieldNamesOf(before, attributes), fieldNamesOf(after, attributes)];
  const moved = new Set(
    [...had].flatMap(([id, name]) => (has.has(id) && has.get(id) !== name ? [id] : []))
  );
  if (moved.size === 0) return;
  for (const { id } of await tx.deliveries.listTargets(workspace, code)) {
    const target = await tx.deliveries.getTarget(workspace, code, id, true);
    if (target === null || !isAutomaticFile(target)) continue;
    await tx.listings.changeLayout(id, layoutOf(target), null);
    const { fields = [], key_fields = [] } = target.fast_path ?? {};
    if (target.send === 'changes' || [...fields, ...key_fields].some(field => moved.has(field))) {
      await tx.deliveries.deleteBaseline(id);
    }
  }
};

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
  await resendRenamedCodes(tx, before, after);
  const renames = renamedFields(before, after);
  if (renames.size === 0) return;
  const { workspace_id: workspace, code } = after;
  for (const { id } of await tx.deliveries.listTargets(workspace, code)) {
    const target = await tx.deliveries.getTarget(workspace, code, id, true);
    if (target === null) continue;
    const updated = withRenamedFields(target, renames, after);
    const [old, now] = [namingFields(target), namingFields(updated)];
    // The names are in its files, so what it was sent before is of no use
    if (target.send === 'changes' && isAutomaticFile(target))
      await tx.deliveries.deleteBaseline(id);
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
