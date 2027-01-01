import type { Access } from '@hyllahq/api-types/permissions';
import type { DatabaseAdapter } from '../../db/database';
import { linkFieldsOf, resolveLinks, type SentLinks } from '../channels/exportLinks';
import type { ChannelDb } from '../locales/db/localesDatabase';
import { fingerprint } from '../releases/fingerprint';
import { receivedRow } from '../releases/targetPlan';
import { loadExportShaping } from '../variants/flattenExport';
import type { DeliveryTargetDb } from './db/deliveriesDatabase';
import { linkTexts, templateFields } from './columnTemplate';
import { inCurrentNames } from './fieldRenames';

/**
 * The products with a link that the target would be sent otherwise than it holds it, as what it is to
 * has another name, identifier or URL, or is within reach or not. The change feed does not tell: such
 * a change is one of the linked record, or, for an image that was rendered again, none at all.
 */
export const staleLinkRoots = async (
  db: DatabaseAdapter,
  target: DeliveryTargetDb,
  channel: ChannelDb,
  access: Access,
  /** Only the links in these fields, when given */
  fields?: readonly string[]
): Promise<string[]> => {
  const listed = await db.listings.listedLinks(target.id);
  if (listed.length === 0) return [];
  const shaping = await loadExportShaping(db, channel, target.locale);
  const asked = new Set(
    [...linkFieldsOf(shaping).keys()].filter(key => fields?.includes(key) ?? true)
  );
  const current = inCurrentNames(target);
  const held = listed.map(({ entity_id, root_id, links }) => {
    const row = current({ entity_id, level: 0, values: {}, links });
    return {
      root_id,
      links: Object.fromEntries(
        Object.entries(row.links ?? {}).filter(([field]) => asked.has(field))
      )
    };
  });
  const idsOf = (links: SentLinks) =>
    Object.fromEntries(
      Object.entries(links).map(([field, link]) => [
        field,
        Array.isArray(link) ? link.map(({ id }) => id) : link.id
      ])
    );
  const now = await resolveLinks(
    db,
    shaping,
    held.map(({ links }) => idsOf(links)),
    access
  );
  // The names of the fields are the current ones already
  const settings = { ...target, fast_path: null, renamed_fields: null };
  const inTemplates = templateFields(target.output_template);
  const received = (links: SentLinks) =>
    fingerprint([
      receivedRow(settings, { entity_id: '', level: 0, values: idsOf(links), links }),
      // A part of a template can be left out here for a value other than a link
      Object.entries(links).flatMap(([field, link]) =>
        inTemplates.has(field) ? [[field, linkTexts(link)]] : []
      )
    ]);
  const stale = held.filter(({ links }, index) => received(links) !== received(now[index]!));
  return [...new Set(stale.map(({ root_id }) => root_id))];
};
