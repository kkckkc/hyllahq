import { randomUUID } from 'node:crypto';
import { GDSN_FLAG_ATTRIBUTES, type GdsnSettings } from '@hyllahq/api-types/gdsn';
import type { GdsnItem } from './gdsnItem';
import type { GdsnNode, GdsnTransaction } from './gdsnPlan';
import { flagOf, measurementOf } from './gdsnValidation';
import { isEmpty } from './feedValues';
import { escapeXml } from './googleFeed';

const gdsn = (name: string) => `urn:gs1:gdsn:${name}:xsd:3`;

export type GdsnMessageContext = {
  settings: GdsnSettings;
  messageId: string;
  created: Date;
  /** The items are no longer made, as of when the message is. */
  discontinued?: boolean;
};

const element = (name: string, content: string, attributes = '') =>
  content === '' ? '' : `<${name}${attributes}>${content}</${name}>`;

const tag = (name: string, value: unknown, attributes = '') =>
  isEmpty(value) ? '' : element(name, escapeXml(String(value)), attributes);

/** An element of a module, which declares the namespace it is of. */
const moduleXml = (namespace: string, name: string, content: string) =>
  content === ''
    ? ''
    : `<${namespace}:${name} xmlns:${namespace}="${gdsn(namespace)}">${content}</${namespace}:${name}>`;

const identification = (name: string, id: string, gln: string) =>
  element(name, tag('entityIdentification', id) + element('contentOwner', tag('gln', gln)));

const measurement = (name: string, value: unknown) => {
  const read = measurementOf(value);
  return read === null ? '' : tag(name, read.amount, ` measurementUnitCode="${read.unit}"`);
};

const descriptionModule = ({ texts, fields }: GdsnItem) => {
  const inLanguages = (name: string, key: string) =>
    (texts[key] ?? [])
      .map(({ language, text }) => tag(name, text, ` languageCode="${escapeXml(language)}"`))
      .join('');
  return moduleXml(
    'trade_item_description',
    'tradeItemDescriptionModule',
    element(
      'tradeItemDescriptionInformation',
      inLanguages('descriptionShort', 'description_short') +
        inLanguages('functionalName', 'functional_name') +
        inLanguages('tradeItemDescription', 'description') +
        element('brandNameInformation', tag('brandName', fields['brand_name']))
    )
  );
};

const measurementsModule = ({ fields }: GdsnItem) =>
  moduleXml(
    'trade_item_measurements',
    'tradeItemMeasurementsModule',
    element(
      'tradeItemMeasurements',
      measurement('depth', fields['depth']) +
        measurement('height', fields['height']) +
        measurement('netContent', fields['net_content']) +
        measurement('width', fields['width']) +
        element(
          'tradeItemWeight',
          measurement('grossWeight', fields['gross_weight']) +
            measurement('netWeight', fields['net_weight'])
        )
    )
  );

const originModule = ({ fields }: GdsnItem) =>
  moduleXml(
    'place_of_item_activity',
    'placeOfItemActivityModule',
    element(
      'placeOfProductActivity',
      element('countryOfOrigin', tag('countryCode', fields['country_of_origin']))
    )
  );

const FLAG_ELEMENTS: Record<(typeof GDSN_FLAG_ATTRIBUTES)[number], string> = {
  is_base_unit: 'isTradeItemABaseUnit',
  is_consumer_unit: 'isTradeItemAConsumerUnit',
  is_despatch_unit: 'isTradeItemADespatchUnit',
  is_invoice_unit: 'isTradeItemAnInvoiceUnit',
  is_orderable_unit: 'isTradeItemAnOrderableUnit'
};

const dateTime = (value: unknown, fallback: Date) => {
  const date = isEmpty(value) ? fallback : new Date(String(value));
  return (Number.isNaN(date.getTime()) ? fallback : date).toISOString();
};

const tradeItem = (node: GdsnNode, context: GdsnMessageContext) => {
  const { item, children } = node;
  const { settings, created } = context;
  const flags = GDSN_FLAG_ATTRIBUTES.map(name => {
    // What holds nothing is the unit at the bottom of the hierarchy
    const flag =
      flagOf(item.fields[name]) ?? (name === 'is_base_unit' ? item.children.length === 0 : null);
    return flag === null ? '' : tag(FLAG_ELEMENTS[name], flag);
  }).join('');
  const nextLower =
    children.length === 0
      ? ''
      : element(
          'nextLowerLevelTradeItemInformation',
          tag('quantityOfChildren', children.length) +
            tag(
              'totalQuantityOfNextLowerLevelTradeItem',
              children.reduce((total, child) => total + child.quantity, 0)
            ) +
            children
              .map(child =>
                element(
                  'childTradeItem',
                  tag('gtin', child.node.item.gtin) +
                    tag('quantityOfNextLowerLevelTradeItem', child.quantity)
                )
              )
              .join('')
        );
  return element(
    'tradeItem',
    tag('gtin', item.gtin) +
      flags +
      tag('tradeItemUnitDescriptorCode', item.fields['trade_item_unit_descriptor']) +
      element(
        'informationProviderOfTradeItem',
        tag('gln', settings.information_provider_gln) +
          tag('partyName', settings.information_provider_name)
      ) +
      element(
        'gdsnTradeItemClassification',
        tag('gpcCategoryCode', item.brick) + tag('gpcCategoryName', item.brick_name)
      ) +
      nextLower +
      element('targetMarket', tag('targetMarketCountryCode', settings.target_market)) +
      element(
        'tradeItemInformation',
        element(
          'extension',
          descriptionModule(item) + measurementsModule(item) + originModule(item)
        )
      ) +
      element(
        'tradeItemSynchronisationDates',
        tag('lastChangeDateTime', created.toISOString()) +
          tag('discontinuedDateTime', context.discontinued ? created.toISOString() : null) +
          tag('effectiveDateTime', dateTime(item.fields['effective_date'], created))
      )
  );
};

const catalogueItem = (node: GdsnNode, context: GdsnMessageContext): string =>
  element(
    'catalogueItem',
    tag('sourceDataPool', context.settings.data_pool_gln) +
      element('catalogueItemState', tag('catalogueItemStateCode', 'REGISTERED')) +
      tradeItem(node, context) +
      node.children
        .map(child =>
          element(
            'catalogueItemChildItemLink',
            tag('quantity', child.quantity) + catalogueItem(child.node, context)
          )
        )
        .join('')
  );

const header = ({ settings, messageId, created }: GdsnMessageContext, type: string) => {
  const party = (name: string, gln: string) =>
    element(`sh:${name}`, tag('sh:Identifier', gln, ' Authority="GS1"'));
  return element(
    'sh:StandardBusinessDocumentHeader',
    tag('sh:HeaderVersion', '1.0') +
      party('Sender', settings.information_provider_gln) +
      party('Receiver', settings.data_pool_gln) +
      element(
        'sh:DocumentIdentification',
        tag('sh:Standard', 'GS1') +
          tag('sh:TypeVersion', '3.1') +
          tag('sh:InstanceIdentifier', messageId) +
          tag('sh:Type', type) +
          tag('sh:MultipleType', false) +
          tag('sh:CreationDateAndTime', created.toISOString())
      )
  );
};

const message = (
  namespace: string,
  type: string,
  context: GdsnMessageContext,
  transactions: string
) =>
  '<?xml version="1.0" encoding="UTF-8"?>\n' +
  `<${namespace}:${type}Message xmlns:${namespace}="${gdsn(namespace)}" xmlns:sh="http://www.unece.org/cefact/namespaces/StandardBusinessDocumentHeader">` +
  header(context, type) +
  transactions +
  `</${namespace}:${type}Message>\n`;

const transaction = (id: string, command: string, document: string, gln: string) =>
  element(
    'transaction',
    identification('transactionIdentification', id, gln) +
      element(
        'documentCommand',
        element(
          'documentCommandHeader',
          identification('documentCommandIdentification', randomUUID(), gln),
          ` type="${command}"`
        ) + document
      )
  );

const documentOf = (namespace: string, name: string, content: string, created: Date) =>
  element(
    `${namespace}:${name}`,
    tag('creationDateTime', created.toISOString()) + tag('documentStatusCode', 'ORIGINAL') + content
  );

/** The catalogueItemNotification message of the hierarchies, one transaction for each. */
export const toNotificationXml = (
  transactions: readonly GdsnTransaction[],
  context: GdsnMessageContext
) => {
  const gln = context.settings.information_provider_gln;
  return message(
    'catalogue_item_notification',
    'catalogueItemNotification',
    context,
    transactions
      .map(({ id, command, root }) =>
        transaction(
          id,
          command,
          documentOf(
            'catalogue_item_notification',
            'catalogueItemNotification',
            identification('catalogueItemNotificationIdentification', randomUUID(), gln) +
              tag('isReload', false) +
              catalogueItem(root, context),
            context.created
          ),
          gln
        )
      )
      .join('')
  );
};

/** The catalogueItemPublication message, which has the pool give the items to the recipients. */
export const toPublicationXml = (
  transactions: readonly GdsnTransaction[],
  context: GdsnMessageContext
) => {
  const { settings } = context;
  const gln = settings.information_provider_gln;
  return message(
    'catalogue_item_publication',
    'catalogueItemPublication',
    context,
    transactions
      .flatMap(({ root }) =>
        settings.recipient_glns.map(recipient =>
          transaction(
            randomUUID(),
            'ADD',
            documentOf(
              'catalogue_item_publication',
              'catalogueItemPublication',
              identification('catalogueItemPublicationIdentification', randomUUID(), gln) +
                tag('publishToGLN', recipient) +
                element(
                  'catalogueItemReference',
                  tag('dataSource', gln) +
                    tag('gtin', root.item.gtin) +
                    tag('targetMarketCountryCode', settings.target_market)
                ),
              context.created
            ),
            gln
          )
        )
      )
      .join('')
  );
};
