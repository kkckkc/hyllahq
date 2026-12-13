import type { AttributeTypeDefinition } from '@hyllahq/api-types/attributeTypes/definition';
import {
  findAttributeType,
  registerAttributeType
} from '@hyllahq/api-types/attributeTypes/registry';
import { assetReferenceWidget } from './assetReference';
import { booleanWidget } from './boolean';
import { unknownWidget } from './custom';
import { dateWidget } from './date';
import { entityReferenceWidget } from './entityReference';
import { measurementWidget } from './measurement';
import { multiSelectWidget } from './multiSelect';
import { numberWidget } from './number';
import { priceWidget } from './price';
import { richTextWidget } from './richText';
import { selectWidget } from './select';
import { tableWidget } from './table';
import { textWidget } from './text';
import type { AttributeWidget } from './widget';

const widgets = new Map<string, AttributeWidget>(
  Object.entries({
    text: textWidget,
    rich_text: richTextWidget,
    number: numberWidget,
    measurement: measurementWidget,
    select: selectWidget,
    multi_select: multiSelectWidget,
    boolean: booleanWidget,
    date: dateWidget,
    price: priceWidget,
    asset_reference: assetReferenceWidget,
    table: tableWidget,
    entity_reference: entityReferenceWidget
  }) as [string, AttributeWidget][]
);

/** Installs the definition of a plugin's type together with its widget. */
export const registerAttributeWidget = <Config, Valid>(
  plugin: string,
  definition: AttributeTypeDefinition<Config, Valid>,
  widget: AttributeWidget<Config>
) => {
  const code = registerAttributeType(plugin, definition);
  widgets.set(code, widget as AttributeWidget);
  return code;
};

export const widgetOf = (type: string) => widgets.get(type) ?? unknownWidget;

export const typeLabel = (type: string) => findAttributeType(type)?.label ?? type;
