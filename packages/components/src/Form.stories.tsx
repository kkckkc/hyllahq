import type { Meta, StoryObj } from '@storybook/react-vite';
import { Button } from './Button';
import { Field, FieldError, FieldLabel } from './Field';
import { Form, FormActions } from './Form';
import { Input } from './Input';

const meta: Meta = { title: 'Components/Form' };
export default meta;

export const Default: StoryObj = {
  render: () => (
    <Form onSubmit={event => event.preventDefault()}>
      <Field name="name">
        <FieldLabel>Name</FieldLabel>
        <Input required />
        <FieldError />
      </Field>
      <FormActions>
        <Button type="submit">Save</Button>
      </FormActions>
    </Form>
  )
};
