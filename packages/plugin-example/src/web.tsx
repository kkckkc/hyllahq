import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { cellGrid, customDrafts, customSettings } from '@hyllahq/web/attributeTypes/custom';
import type { AttributeWidget, InputProps } from '@hyllahq/web/attributeTypes/widget';
import type { WebPlugin } from '@hyllahq/web/plugins';
import { type Dimensions, dimensionsType } from './definition';

const sides = [
  ['length', 'Length'],
  ['width', 'Width'],
  ['height', 'Height']
] as const;

const DimensionsInput = ({ draft, disabled, onChange }: InputProps) => {
  const value = (draft.kind === 'custom' ? (draft.value ?? {}) : {}) as Partial<Dimensions>;
  return (
    <div style={{ display: 'flex', gap: 8 }}>
      {sides.map(([side, label]) => (
        // A field of its own, so that each input has its own name
        <Field key={side}>
          <FieldLabel optional={false}>{`${label} (cm)`}</FieldLabel>
          <Input
            type="number"
            disabled={disabled}
            value={value[side] ?? ''}
            onChange={event => {
              const next = {
                ...value,
                [side]: event.target.value === '' ? undefined : Number(event.target.value)
              };
              onChange({
                kind: 'custom',
                value: Object.values(next).every(part => part === undefined) ? undefined : next
              });
            }}
          />
        </Field>
      ))}
    </div>
  );
};

const dimensionsWidget: AttributeWidget = {
  Input: DimensionsInput,
  ...customDrafts,
  settings: customSettings,
  sample: () => ['30 x 20 x 10', 'cm'],
  grid: cellGrid(dimensionsType)
};

/** The web half of the example plugin. */
export const exampleWebPlugin: WebPlugin = {
  code: 'example',
  attributeTypes: [{ definition: dimensionsType, widget: dimensionsWidget }]
};
