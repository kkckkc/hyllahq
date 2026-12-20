import {
  AlertDialog,
  AlertDialogActions,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle
} from '@hyllahq/components/AlertDialog';
import { Button } from '@hyllahq/components/Button';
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
        <AlertDialogClose render={<Button variant="ghost" tone="neutral" />}>
          {t('common.cancel')}
        </AlertDialogClose>
        <AlertDialogClose render={<Button tone="danger" />} onClick={onConfirm}>
          {action}
        </AlertDialogClose>
      </AlertDialogActions>
    </AlertDialogContent>
  </AlertDialog>
);
