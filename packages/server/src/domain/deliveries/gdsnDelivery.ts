import { randomUUID } from 'node:crypto';
import type { Access } from '@hyllahq/api-types/permissions';
import type { DeliveryRejection } from '@hyllahq/api-types/deliveriesContract';
import type { GdsnSettings } from '@hyllahq/api-types/gdsn';
import { zipSync } from 'fflate';
import type { DatabaseAdapter } from '../../db/database';
import { exportChannel } from '../channels/channelExport';
import type { ChannelDb } from '../locales/db/localesDatabase';
import { PermanentJobError } from '../jobs/jobRetry';
import type { ExportedEntity } from '../variants/flattenExport';
import type { DeliveryTargetDb, GdsnItemDb } from './db/deliveriesDatabase';
import type { DeliveryFile } from './deliveryOutput';
import { exportOptionsOf, withLinkUrls } from './linkValues';
import { validateDelivery } from './deliveryValidation';
import { buildGdsnItems, type PackageLink } from './gdsnItem';
import { hashOfItem, planGdsnDiscontinue, planGdsnSend, type GdsnTransaction } from './gdsnPlan';
import { validateGdsnItems } from './gdsnValidation';
import { type GdsnMessageContext, toNotificationXml, toPublicationXml } from './gdsnXml';

const settingsOf = (target: DeliveryTargetDb): GdsnSettings => {
  if (target.gdsn === null) throw new PermanentJobError('The target has no GDSN settings');
  return target.gdsn;
};

export type GdsnSend = {
  /** The notification and, with recipients, the publication; none when nothing is to be sent. */
  files: DeliveryFile[];
  /** The records in the files. */
  records: number;
  /** Stores what was sent, with the outcome of the delivery. */
  record: (tx: DatabaseAdapter) => Promise<void>;
};

const xmlFile = (name: string, content: string, records: number): DeliveryFile => ({
  name,
  contentType: 'application/xml; charset=utf-8',
  bytes: Buffer.from(content, 'utf8'),
  records
});

const sendOf = (
  target: DeliveryTargetDb,
  channelCode: string,
  transactions: readonly GdsnTransaction[],
  sent: readonly GdsnItemDb[],
  discontinued: boolean
): GdsnSend => {
  const settings = settingsOf(target);
  const context: GdsnMessageContext = {
    settings,
    messageId: randomUUID(),
    created: new Date(),
    discontinued
  };
  const items = new Map(
    transactions.flatMap(transaction =>
      transaction.items.map(item => [item.entity_id, { item, transaction }] as const)
    )
  );
  const name = (kind: string) =>
    `${channelCode}-${kind}-${context.created.toISOString().slice(0, 10)}-${context.messageId}.xml`;
  const files =
    transactions.length === 0
      ? []
      : [
          xmlFile(name('CIN'), toNotificationXml(transactions, context), items.size),
          // A discontinued item was published when it was first sent
          ...(settings.recipient_glns.length === 0 || discontinued
            ? []
            : [
                xmlFile(
                  name('CIP'),
                  toPublicationXml(transactions, { ...context, messageId: randomUUID() }),
                  items.size
                )
              ])
        ];
  const known = new Map(sent.map(row => [row.entity_id, row]));
  return {
    files,
    records: items.size,
    record: async tx => {
      if (items.size === 0) return;
      for (const [entityId, { item, transaction }] of items) {
        const before = known.get(entityId);
        await tx.deliveries.saveGdsnItem({
          target_id: target.id,
          entity_id: entityId,
          workspace_id: target.workspace_id,
          gtin: item.gtin,
          data: item,
          content_hash: discontinued ? '' : hashOfItem(item),
          message_id: context.messageId,
          transaction_id: transaction.id,
          command: transaction.command,
          status: 'sent',
          accepted: before?.accepted ?? false,
          rejection_ids: before?.rejection_ids ?? [],
          sent_at: context.created
        });
      }
      await tx.deliveries.deleteGdsnResponses(target.id, [...items.keys()]);
    }
  };
};

const linksOf = async (
  db: DatabaseAdapter,
  workspaceId: string,
  settings: GdsnSettings
): Promise<PackageLink[]> => {
  if (settings.hierarchy === null) return [];
  const { relation_type, quantity_field } = settings.hierarchy;
  if ((await db.relations.getType(workspaceId, relation_type)) === null) {
    throw new PermanentJobError('The relation type of the packaging hierarchy is gone');
  }
  return (await db.relations.listByType(workspaceId, relation_type)).map(relation => ({
    source_entity_id: relation.source_entity_id,
    target_entity_id: relation.target_entity_id,
    quantity: relation.data[quantity_field]
  }));
};

/**
 * What a GDSN target sends now: the items that are new, changed or rejected, after those that
 * break the rules of the target or of the data pool are held back.
 */
export const prepareGdsnSend = async (
  db: DatabaseAdapter,
  target: DeliveryTargetDb,
  channel: ChannelDb,
  access: Access,
  rootIds?: readonly string[],
  publicAppUrl?: string
) => {
  const settings = settingsOf(target);
  const locales = [
    target.locale,
    ...settings.additional_locales.filter(
      locale => locale !== target.locale && channel.locale_codes.includes(locale)
    )
  ];
  const exports: { locale: string; entities: ExportedEntity[] }[] = [];
  for (const locale of locales) {
    exports.push({
      locale,
      entities: await exportChannel(db, channel, locale, access, rootIds, exportOptionsOf(target))
    });
  }
  const entities = exports[0]!.entities;
  const items = buildGdsnItems(
    exports.map(({ locale, entities }) => ({
      locale,
      entities: entities.map(entity => withLinkUrls(entity, publicAppUrl))
    })),
    target.output_template,
    await linksOf(db, target.workspace_id, settings)
  );
  // One message holds every locale, so a check that fails in any of them holds the record back
  const failed = Map.groupBy(
    exports.flatMap(({ entities }) => entities.filter(entity => entity.failed_checks)),
    entity => entity.entity_id
  );
  const ruled = validateDelivery(
    entities.map(entity => {
      const checks = (failed.get(entity.entity_id) ?? []).flatMap(one => one.failed_checks ?? []);
      return checks.length === 0
        ? entity
        : { ...entity, failed_checks: [...new Map(checks.map(one => [one.name, one])).values()] };
    }),
    target.validation_rules,
    target.output_template
  );
  const checked = validateGdsnItems(
    items,
    new Set(ruled.rejections.map(rejection => rejection.entity_id))
  );
  const rejections: DeliveryRejection[] = [...ruled.rejections, ...checked.rejections];
  const sent = await db.deliveries.listGdsnItems(target.id);
  const send = sendOf(target, channel.code, planGdsnSend(checked.accepted, sent), sent, false);
  const included = new Set(checked.accepted.map(item => item.entity_id));
  const sending = new Set(send.files.length === 0 ? [] : included);
  return {
    send,
    rejections,
    rejectedRecords: new Set(rejections.map(rejection => rejection.entity_id)).size,
    accepted: checked.accepted.length,
    delivered: entities.filter(entity => sending.has(entity.entity_id))
  };
};

/** The refresh that tells the pool the archived records are no longer made. */
export const prepareGdsnDiscontinue = async (
  db: DatabaseAdapter,
  target: DeliveryTargetDb,
  channelCode: string,
  archived: ReadonlySet<string>
) => {
  const sent = await db.deliveries.listGdsnItems(target.id);
  return sendOf(target, channelCode, planGdsnDiscontinue(sent, archived), sent, true);
};

/** One download of several messages. */
export const zipOf = (files: readonly DeliveryFile[], channelCode: string): DeliveryFile => ({
  name: `${channelCode}-gdsn-${new Date().toISOString().slice(0, 10)}.zip`,
  contentType: 'application/zip',
  bytes: Buffer.from(zipSync(Object.fromEntries(files.map(file => [file.name, file.bytes])))),
  records: files[0]!.records
});
