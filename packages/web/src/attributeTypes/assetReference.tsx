import { noSettings, textDrafts } from './drafts';
import { TextInput } from './TextInput';
import { defineWidget, type InputProps } from './widget';

const ValueField = (props: InputProps) => <TextInput {...props} placeholder="Asset id" />;

export const assetReferenceWidget = defineWidget({
  Input: ValueField,
  ...textDrafts,
  settings: noSettings,
  sample: () => ['insulation_diagram.png', '']
});
