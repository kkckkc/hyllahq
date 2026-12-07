import type { Meta, StoryObj } from '@storybook/react-vite';
import { Button } from './Button';
import { Field, FieldLabel } from './Field';
import { Input } from './Input';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from './Dialog';

const meta: Meta = { title: 'Components/Dialog' };
export default meta;

export const Default: StoryObj = {
  render: () => (
    <Dialog>
      <DialogTrigger render={<Button />}>Edit product</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit product</DialogTitle>
          <DialogDescription>Changes are saved to the catalogue.</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <Field>
            <FieldLabel>Name</FieldLabel>
            <Input defaultValue="Trail jacket" />
          </Field>
        </DialogBody>
        <DialogActions>
          <DialogClose render={<Button variant="outline" tone="neutral" />}>Cancel</DialogClose>
          <DialogClose render={<Button />}>Save</DialogClose>
        </DialogActions>
      </DialogContent>
    </Dialog>
  )
};
