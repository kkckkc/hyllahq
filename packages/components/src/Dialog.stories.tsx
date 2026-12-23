import type { Meta, StoryObj } from '@storybook/react-vite';
import type { ReactNode } from 'react';
import { Button } from './Button';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogForm,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from './Dialog';
import { DialogCancel, DialogConfirm, DialogRemove, DialogSecondary } from './DialogButtons';
import { Field, FieldLabel } from './Field';
import { Input } from './Input';

const meta: Meta = {
  title: 'Components/Dialog',
  parameters: {
    docs: {
      description: {
        component:
          'Actions use the role buttons from `DialogButtons`, in this order: `DialogRemove` (start edge), `DialogCancel`, `DialogSecondary`, `DialogConfirm`. When Close or Done is the only action, it is a `DialogConfirm`.'
      }
    }
  }
};
export default meta;

const Example = ({ title, children }: { title: string; children: ReactNode }) => (
  <Dialog>
    <DialogTrigger render={<Button />}>{title}</DialogTrigger>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>Changes are saved to the catalogue.</DialogDescription>
      </DialogHeader>
      <DialogForm onSubmit={event => event.preventDefault()}>
        <DialogBody>
          <Field>
            <FieldLabel>Name</FieldLabel>
            <Input defaultValue="Trail jacket" />
          </Field>
        </DialogBody>
        <DialogActions>{children}</DialogActions>
      </DialogForm>
    </DialogContent>
  </Dialog>
);

/** A form: Cancel, then the confirm action that submits it. */
export const Default: StoryObj = {
  render: () => (
    <Example title="Edit product">
      <DialogClose render={<DialogCancel />}>Cancel</DialogClose>
      <DialogConfirm type="submit">Save</DialogConfirm>
    </Example>
  )
};

/** An alternative stands between Cancel and the confirm action. */
export const SecondaryAction: StoryObj = {
  render: () => (
    <Example title="Propose changes">
      <DialogClose render={<DialogCancel />}>Cancel</DialogClose>
      <DialogSecondary>Save as draft</DialogSecondary>
      <DialogConfirm type="submit">Submit for approval</DialogConfirm>
    </Example>
  )
};

/** Removing what the dialog edits is set apart at the start edge. */
export const RemoveAction: StoryObj = {
  render: () => (
    <Example title="Edit level">
      <DialogRemove>Remove level</DialogRemove>
      <DialogClose render={<DialogCancel />}>Cancel</DialogClose>
      <DialogConfirm type="submit">Done</DialogConfirm>
    </Example>
  )
};

/** While the action runs, the buttons are disabled. */
export const Pending: StoryObj = {
  render: () => (
    <Example title="Save product">
      <DialogCancel disabled>Cancel</DialogCancel>
      <DialogConfirm type="submit" disabled>
        Saving…
      </DialogConfirm>
    </Example>
  )
};

/** The only action is a confirm action, also when it just closes the dialog. */
export const OnlyClose: StoryObj = {
  render: () => (
    <Dialog>
      <DialogTrigger render={<Button />}>Show deliveries</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Deliveries</DialogTitle>
        </DialogHeader>
        <DialogBody>Nothing has been delivered yet.</DialogBody>
        <DialogActions>
          <DialogClose render={<DialogConfirm />}>Close</DialogClose>
        </DialogActions>
      </DialogContent>
    </Dialog>
  )
};
