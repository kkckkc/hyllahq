import type { RegistryEnvironment } from '@hyllahq/api-types/passportRegistry';
import {
  AlertDialog,
  AlertDialogActions,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle
} from '@hyllahq/components/AlertDialog';
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import { t } from '../i18n/i18n';

/** Asks before passports are registered, which cannot be undone in production. */
export const RegisterDialog = ({
  title,
  environment,
  onConfirm,
  onClose
}: {
  title: string;
  environment: RegistryEnvironment;
  onConfirm: () => void;
  onClose: () => void;
}) => (
  <AlertDialog open onOpenChange={open => !open && onClose()}>
    <AlertDialogContent>
      <AlertDialogTitle>{title}</AlertDialogTitle>
      <AlertDialogDescription>
        {t(
          environment === 'production'
            ? 'channels.registerProductionHint'
            : 'channels.registerAcceptanceHint'
        )}
      </AlertDialogDescription>
      <AlertDialogActions>
        <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
        <DialogConfirm
          onClick={() => {
            onConfirm();
            onClose();
          }}
        >
          {t('channels.registerConfirm')}
        </DialogConfirm>
      </AlertDialogActions>
    </AlertDialogContent>
  </AlertDialog>
);
