import { attributeConfigSchemas } from '../attributesContract';
import { defineAttributeType, fail } from './definition';
import { parseText, plainCell } from './values';

export const assetReferenceType = defineAttributeType({
  code: 'asset_reference',
  label: 'Asset reference',
  hint: 'Image, video or file',
  configSchema: attributeConfigSchemas.asset_reference,
  validate: raw => {
    const id = parseText(raw, 200);
    if (id === '') fail('Expected an asset id');
    return id;
  },
  normalise: value => value,
  toCell: plainCell,
  fromCell: cell => cell.trim(),
  display: () => null
});
