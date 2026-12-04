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

const meta: Meta = { title: 'Components/AlertDialog' };
export default meta;

export const Default: StoryObj = {
  render: () => (
    <AlertDialog>
      <AlertDialogTrigger render={<Button tone="danger" />}>Delete</AlertDialogTrigger>
      <AlertDialogContent size="sm">
        <AlertDialogTitle>Delete product?</AlertDialogTitle>
        <AlertDialogDescription>This cannot be undone.</AlertDialogDescription>
        <AlertDialogActions>
          <AlertDialogClose render={<Button variant="outline" tone="neutral" />}>
            Cancel
          </AlertDialogClose>
          <AlertDialogClose render={<Button tone="danger" />}>Delete</AlertDialogClose>
        </AlertDialogActions>
      </AlertDialogContent>
    </AlertDialog>
  )
};
