import { Switch } from '@hyllahq/components/Switch';
import { isEmptyDraft, noSettings } from './drafts';
import { defineWidget, type InputProps } from './widget';

const ValueField = ({ attribute, draft, disabled, onChange }: InputProps) =>
  draft.kind !== 'boolean' ? null : (
    <Switch
      checked={draft.checked}
      disabled={disabled}
      aria-label={attribute.label}
      onCheckedChange={checked => onChange({ kind: 'boolean', checked })}
    />
  );

export const booleanWidget = defineWidget({
  Input: ValueField,
  draftFrom: value => ({ kind: 'boolean', checked: value === true }),
  valueFrom: draft => (draft.kind === 'boolean' ? draft.checked : undefined),
  isEmpty: isEmptyDraft,
  settings: noSettings,
  sample: () => ['Yes', ''],
  grid: {
    textOf: value => (value === undefined || value === null ? '' : String(value === true)),
    draftOf: text => ({ kind: 'boolean', checked: text === 'true' }),
    options: () => [
      { value: 'true', label: 'Yes' },
      { value: 'false', label: 'No' }
    ]
  }
});
