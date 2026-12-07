import type { Meta, StoryObj } from '@storybook/react-vite';
import { Field, FieldDescription, FieldError, FieldLabel } from './Field';
import { Input } from './Input';

const meta: Meta = { title: 'Components/Field' };
export default meta;

export const Default: StoryObj = {
  render: () => (
    <div style={{ display: 'grid', gap: 16, width: 240 }}>
      <Field>
        <FieldLabel>Product name</FieldLabel>
        <Input />
        <FieldDescription>Shown in the catalogue.</FieldDescription>
      </Field>
      <Field>
        <FieldLabel optional>Subtitle</FieldLabel>
        <Input />
      </Field>
      <Field invalid>
        <FieldLabel>SKU</FieldLabel>
        <Input defaultValue="??" />
        <FieldError match>Only letters and digits.</FieldError>
      </Field>
    </div>
  )
};
