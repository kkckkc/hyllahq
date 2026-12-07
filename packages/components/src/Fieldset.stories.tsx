import type { Meta, StoryObj } from '@storybook/react-vite';
import { Button } from './Button';
import { Checkbox } from './Checkbox';
import { Field, FieldLabel } from './Field';
import { Fieldset, FieldsetAction, FieldsetLegend } from './Fieldset';
import { Input } from './Input';

const meta: Meta = { title: 'Components/Fieldset' };
export default meta;

export const Default: StoryObj = {
  render: () => (
    <Fieldset variant="boxed">
      <FieldsetLegend>Channels</FieldsetLegend>
      <Checkbox defaultChecked>Web shop</Checkbox>
      <Checkbox>Print catalogue</Checkbox>
    </Fieldset>
  )
};

const fields = (
  <>
    <Field>
      <FieldLabel>Name</FieldLabel>
      <Input />
    </Field>
    <Field>
      <FieldLabel optional>Description</FieldLabel>
      <Input />
    </Field>
  </>
);

export const Section: StoryObj = {
  render: () => (
    <div style={{ display: 'grid', gap: 16, width: 360 }}>
      <Fieldset variant="section">
        <FieldsetLegend>Properties</FieldsetLegend>
        {fields}
      </Fieldset>
      <Fieldset variant="section">
        <FieldsetLegend supplementary="optional">Locales</FieldsetLegend>
        <FieldsetAction>
          <Button variant="ghost" tone="neutral" size="sm">
            Select all
          </Button>
        </FieldsetAction>
        {fields}
      </Fieldset>
      <Fieldset variant="section">
        <FieldsetLegend icon={2}>Publishing</FieldsetLegend>
        {fields}
      </Fieldset>
    </div>
  )
};
