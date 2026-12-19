import type { DeliveryTemplateColumn } from '@hyllahq/api-types/deliveriesContract';
import { GDSN_ATTRIBUTES, GDSN_TEXT_ATTRIBUTES } from '@hyllahq/api-types/gdsn';
import { normalizeGtin } from '@hyllahq/api-types/gs1DigitalLink';
import type { ExportedEntity } from '../variants/flattenExport';
import { applyTemplate } from './deliveryTemplate';
import { isEmpty } from './feedValues';

export type GdsnText = { language: string; text: string };

/** A record as the trade item it is sent as. */
export type GdsnItem = {
  entity_id: string;
  /** As 14 digits, or as the record has it when it is not a valid GTIN. */
  gtin: string;
  fields: Record<string, unknown>;
  /** By attribute, one text for each language that has one. */
  texts: Record<string, GdsnText[]>;
  brick: string | null;
  brick_name: string | null;
  /** What the item holds, when it is a package of other items. */
  children: { entity_id: string; gtin: string; quantity: number }[];
};

export type PackageLink = { source_entity_id: string; target_entity_id: string; quantity: unknown };

/** The records a channel exports in one locale. */
export type LocaleExport = { locale: string; entities: readonly ExportedEntity[] };

/** The language a locale is written in, as GS1 names it: `sv` of `sv-SE`. */
export const languageOfLocale = (locale: string) => locale.toLowerCase().split(/[-_]/)[0] || 'en';

const valuesOf = (entity: ExportedEntity, template: readonly DeliveryTemplateColumn[] | null) =>
  template === null ? entity.values : applyTemplate(template, entity, 'json');

/**
 * The items of the exported records. The fields come from the first export; the texts from each of
 * them. A link to a record that is not exported keeps an empty GTIN, which validation refuses.
 */
export const buildGdsnItems = (
  exports: readonly LocaleExport[],
  template: readonly DeliveryTemplateColumn[] | null,
  links: readonly PackageLink[]
): GdsnItem[] => {
  const [primary, ...others] = exports;
  if (primary === undefined) return [];
  const textValues = new Map(
    [primary, ...others].map(({ locale, entities }) => [
      languageOfLocale(locale),
      new Map(entities.map(entity => [entity.entity_id, valuesOf(entity, template)]))
    ])
  );

  const items = primary.entities.map((entity): GdsnItem => {
    const values = valuesOf(entity, template);
    const fields: Record<string, unknown> = {};
    for (const name of [...GDSN_ATTRIBUTES].sort()) {
      if ((GDSN_TEXT_ATTRIBUTES as readonly string[]).includes(name)) continue;
      if (!isEmpty(values[name])) fields[name] = values[name];
    }
    const texts: Record<string, GdsnText[]> = {};
    for (const name of GDSN_TEXT_ATTRIBUTES) {
      const found = [...textValues].flatMap(([language, byId]) => {
        const value = byId.get(entity.entity_id)?.[name];
        return isEmpty(value) ? [] : [{ language, text: String(value) }];
      });
      if (found.length > 0) texts[name] = found;
    }
    const category = entity.category?.source === 'gpc' ? entity.category : undefined;
    const gtin = String(fields['gtin'] ?? '').trim();
    return {
      entity_id: entity.entity_id,
      gtin: normalizeGtin(gtin) ?? gtin,
      fields,
      texts,
      brick:
        category?.external_id ??
        (isEmpty(fields['gpc_brick']) ? null : String(fields['gpc_brick'])),
      brick_name: category?.path.at(-1) ?? null,
      children: []
    };
  });

  const byId = new Map(items.map(item => [item.entity_id, item]));
  for (const link of links) {
    byId.get(link.source_entity_id)?.children.push({
      entity_id: link.target_entity_id,
      gtin: byId.get(link.target_entity_id)?.gtin ?? '',
      quantity: Number(link.quantity)
    });
  }
  for (const item of items) item.children.sort((a, b) => a.entity_id.localeCompare(b.entity_id));
  return items;
};
