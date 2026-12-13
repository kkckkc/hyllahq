import { assetReferenceType } from './assetReference';
import { booleanType } from './boolean';
import { dateType } from './date';
import { AttributeValueError, type AttributeTypeDefinition } from './definition';
import { entityReferenceType } from './entityReference';
import { measurementType } from './measurement';
import { multiSelectType } from './multiSelect';
import { numberType } from './number';
import { priceType } from './price';
import { richTextType } from './richText';
import { selectType } from './select';
import { tableType } from './table';
import { textType } from './text';

const codePattern = /^[a-z][a-z0-9_]*$/;

/** Every installed type by its full code. Process-wide: what is installed is fixed at build time. */
const installed = new Map<string, AttributeTypeDefinition>(
  [
    textType,
    richTextType,
    numberType,
    measurementType,
    selectType,
    multiSelectType,
    booleanType,
    dateType,
    priceType,
    assetReferenceType,
    tableType,
    entityReferenceType
  ].map(definition => [definition.code, definition as AttributeTypeDefinition])
);

/** What was registered under each code, so that registering the same again is harmless. */
const registered = new Map<string, AttributeTypeDefinition>();

/** Installs a plugin's type as `<plugin>.<code>`, and returns that code. */
export const registerAttributeType = <Config, Valid>(
  plugin: string,
  definition: AttributeTypeDefinition<Config, Valid>
) => {
  if (!codePattern.test(plugin)) throw new Error(`Invalid plugin code '${plugin}'`);
  if (!codePattern.test(definition.code)) {
    throw new Error(`Invalid attribute type code '${definition.code}' from plugin '${plugin}'`);
  }
  const code = `${plugin}.${definition.code}` as const;
  const source = definition as AttributeTypeDefinition;
  const earlier = registered.get(code);
  if (earlier !== undefined && earlier !== source) {
    throw new Error(`Attribute type '${code}' is already registered`);
  }
  registered.set(code, source);
  installed.set(code, { ...source, code });
  return code;
};

export const findAttributeType = (code: string) => installed.get(code);

export const listAttributeTypes = () => [...installed.values()];

/** The type of an attribute that is about to be written: it must be installed. */
export const requireAttributeType = (code: string) => {
  const definition = installed.get(code);
  if (!definition) throw new AttributeValueError(`The attribute type '${code}' is not installed`);
  return definition;
};
