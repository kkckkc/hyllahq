import { t } from '../i18n/i18n';
import {
  AlertDialog,
  AlertDialogActions,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle
} from '@hyllahq/components/AlertDialog';
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import styles from './ConfirmDialog.module.css';

/** Asks before something is done, and shows why it failed when the server refuses. */
export const ConfirmDialog = ({
  open,
  title,
  description,
  error,
  pending,
  confirmLabel,
  destructive = true,
  onConfirm,
  onClose
}: {
  open: boolean;
  title: string;
  description: string;
  /** The message of a failed attempt */
  error?: string | undefined;
  pending: boolean;
  confirmLabel: string;
  /** Whether something is lost; false for what can be reversed */
  destructive?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) => (
  <AlertDialog open={open} onOpenChange={next => !next && onClose()}>
    <AlertDialogContent>
      <AlertDialogTitle>{title}</AlertDialogTitle>
      <AlertDialogDescription>{description}</AlertDialogDescription>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <AlertDialogActions>
        <AlertDialogClose render={<DialogCancel />}>{t('common.cancel')}</AlertDialogClose>
        <DialogConfirm destructive={destructive} disabled={pending} onClick={onConfirm}>
          {confirmLabel}
        </DialogConfirm>
      </AlertDialogActions>
    </AlertDialogContent>
  </AlertDialog>
);
