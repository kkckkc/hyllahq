import type { Meta, StoryObj } from '@storybook/react-vite';
import { Button } from './Button';
import {
  Dialog,
  DialogActions,
  DialogClose,
  DialogContent,
  DialogDescription,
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
        <DialogTitle>Edit product</DialogTitle>
        <DialogDescription>Changes are saved to the catalogue.</DialogDescription>
        <DialogActions>
          <DialogClose render={<Button variant="outline" tone="neutral" />}>Cancel</DialogClose>
          <DialogClose render={<Button />}>Save</DialogClose>
        </DialogActions>
      </DialogContent>
    </Dialog>
  )
};
