import { t } from '../i18n/i18n';
import {
  AlertDialog,
  AlertDialogActions,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle
} from '@hyllahq/components/AlertDialog';
import { Button } from '@hyllahq/components/Button';

/** Asks before something destructive, and shows why it failed when the server refuses. */
export const ConfirmDialog = ({
  open,
  title,
  description,
  error,
  pending,
  confirmLabel,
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
  onConfirm: () => void;
  onClose: () => void;
}) => (
  <AlertDialog open={open} onOpenChange={next => !next && onClose()}>
    <AlertDialogContent>
      <AlertDialogTitle>{title}</AlertDialogTitle>
      <AlertDialogDescription>
        {description}
        {error && <> {error}</>}
      </AlertDialogDescription>
      <AlertDialogActions>
        <AlertDialogClose render={<Button variant="ghost" tone="neutral" />}>
          {t('common.cancel')}
        </AlertDialogClose>
        <Button tone="danger" disabled={pending} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </AlertDialogActions>
    </AlertDialogContent>
  </AlertDialog>
);
