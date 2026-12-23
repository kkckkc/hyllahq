import {
  AlertDialog,
  AlertDialogActions,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle
} from '@hyllahq/components/AlertDialog';
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import { t } from '../i18n/i18n';

export const ConfirmDialog = ({
  title,
  description,
  action,
  onConfirm,
  onClose
}: {
  title: string;
  description: string;
  action: string;
  onConfirm: () => void;
  onClose: () => void;
}) => (
  <AlertDialog open onOpenChange={open => !open && onClose()}>
    <AlertDialogContent>
      <AlertDialogTitle>{title}</AlertDialogTitle>
      <AlertDialogDescription>{description}</AlertDialogDescription>
      <AlertDialogActions>
        <AlertDialogClose render={<DialogCancel />}>{t('common.cancel')}</AlertDialogClose>
        <AlertDialogClose render={<DialogConfirm destructive />} onClick={onConfirm}>
          {action}
        </AlertDialogClose>
      </AlertDialogActions>
    </AlertDialogContent>
  </AlertDialog>
);
