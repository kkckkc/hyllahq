import type { Meta, StoryObj } from '@storybook/react-vite';
import {
  AlertDialog,
  AlertDialogActions,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogTrigger
} from './AlertDialog';
import { Button } from './Button';
import { DialogCancel, DialogConfirm } from './DialogButtons';

const meta: Meta = { title: 'Components/AlertDialog' };
export default meta;

/** Something is lost, so the confirm action is destructive. */
export const Default: StoryObj = {
  render: () => (
    <AlertDialog>
      <AlertDialogTrigger render={<Button tone="danger" />}>Delete</AlertDialogTrigger>
      <AlertDialogContent size="sm">
        <AlertDialogTitle>Delete product?</AlertDialogTitle>
        <AlertDialogDescription>This cannot be undone.</AlertDialogDescription>
        <AlertDialogActions>
          <AlertDialogClose render={<DialogCancel />}>Cancel</AlertDialogClose>
          <AlertDialogClose render={<DialogConfirm destructive />}>Delete</AlertDialogClose>
        </AlertDialogActions>
      </AlertDialogContent>
    </AlertDialog>
  )
};

/** What can be reversed is confirmed with the primary tone. */
export const Reversible: StoryObj = {
  render: () => (
    <AlertDialog>
      <AlertDialogTrigger render={<Button />}>Restore</AlertDialogTrigger>
      <AlertDialogContent size="sm">
        <AlertDialogTitle>Restore version 3?</AlertDialogTitle>
        <AlertDialogDescription>The current version stays in the history.</AlertDialogDescription>
        <AlertDialogActions>
          <AlertDialogClose render={<DialogCancel />}>Cancel</AlertDialogClose>
          <AlertDialogClose render={<DialogConfirm />}>Restore</AlertDialogClose>
        </AlertDialogActions>
      </AlertDialogContent>
    </AlertDialog>
  )
};
