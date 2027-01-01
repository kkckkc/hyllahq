import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogForm,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import type { ReactNode } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';

/** A dialog with one group of the settings of a channel. */
export const ChannelSettingsDialog = ({
  title,
  description,
  size,
  problem = null,
  error,
  disabled,
  confirm = t('common.save'),
  children,
  onSubmit,
  onClose
}: {
  title: string;
  description: string;
  size?: 'md' | 'lg';
  /** Why what was entered cannot be saved */
  problem?: string | null;
  /** Why saving failed */
  error: unknown;
  disabled: boolean;
  confirm?: string;
  children: ReactNode;
  onSubmit: () => void;
  onClose: () => void;
}) => {
  const message = problem ?? (error ? errorMessage(error) : null);
  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent {...(size && { size })}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogForm
          onSubmit={event => {
            event.preventDefault();
            // Not to a form that the dialog is opened from
            event.stopPropagation();
            onSubmit();
          }}
        >
          <DialogBody>
            {children}
            {message !== null && (
              <p className={dialogStyles.error} role="alert">
                {message}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
            <DialogConfirm type="submit" disabled={disabled || problem !== null}>
              {confirm}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
