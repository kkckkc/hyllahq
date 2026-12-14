import { t } from '../i18n/i18n';
import { noSettings, textDrafts } from './drafts';
import { TextInput } from './TextInput';
import { defineWidget, type InputProps } from './widget';

const ValueField = (props: InputProps) => (
  <TextInput {...props} placeholder={t('attributeTypes.assetId')} />
);

export const assetReferenceWidget = defineWidget({
  Input: ValueField,
  ...textDrafts,
  settings: noSettings,
  sample: () => ['insulation_diagram.png', '']
});
