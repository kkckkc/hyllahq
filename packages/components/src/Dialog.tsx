import { Dialog as BaseDialog } from '@base-ui/react/dialog';
import type { ComponentProps } from 'react';
import { cx, type Size, type StyledProps } from './cx';
import styles from './Dialog.module.css';

export const Dialog = BaseDialog.Root;
export const DialogTrigger = BaseDialog.Trigger;
export const DialogClose = BaseDialog.Close;

export const DialogContent = ({
  size = 'md',
  className,
  ...props
}: StyledProps<ComponentProps<typeof BaseDialog.Popup>> & { size?: Size }) => (
  <BaseDialog.Portal>
    <BaseDialog.Backdrop className={styles.backdrop} />
    <BaseDialog.Viewport className={styles.viewport}>
      <BaseDialog.Popup {...props} className={cx(styles.dialog, className)} data-size={size} />
    </BaseDialog.Viewport>
  </BaseDialog.Portal>
);

export const DialogTitle = ({
  className,
  ...props
}: StyledProps<ComponentProps<typeof BaseDialog.Title>>) => (
  <BaseDialog.Title {...props} className={cx(styles.title, className)} />
);

export const DialogDescription = ({
  className,
  ...props
}: StyledProps<ComponentProps<typeof BaseDialog.Description>>) => (
  <BaseDialog.Description {...props} className={cx(styles.description, className)} />
);

export const DialogActions = ({ className, ...props }: ComponentProps<'div'>) => (
  <div {...props} className={cx(styles.actions, className)} />
);
