import { AlertDialog as BaseAlertDialog } from '@base-ui/react/alert-dialog';
import type { ComponentProps } from 'react';
import styles from './AlertDialog.module.css';
import { cx, type Size, type StyledProps } from './cx';

export const AlertDialog = BaseAlertDialog.Root;
export const AlertDialogTrigger = BaseAlertDialog.Trigger;
export const AlertDialogClose = BaseAlertDialog.Close;

export const AlertDialogContent = ({
  size = 'md',
  align = 'start',
  className,
  ...props
}: StyledProps<ComponentProps<typeof BaseAlertDialog.Popup>> & {
  size?: Size;
  align?: 'start' | 'center';
}) => (
  <BaseAlertDialog.Portal>
    <BaseAlertDialog.Backdrop className={styles.backdrop} />
    <BaseAlertDialog.Viewport className={styles.viewport}>
      <BaseAlertDialog.Popup
        {...props}
        className={cx(styles.dialog, className)}
        data-size={size}
        data-align={align}
      />
    </BaseAlertDialog.Viewport>
  </BaseAlertDialog.Portal>
);

export const AlertDialogTitle = ({
  className,
  ...props
}: StyledProps<ComponentProps<typeof BaseAlertDialog.Title>>) => (
  <BaseAlertDialog.Title {...props} className={cx(styles.title, className)} />
);

export const AlertDialogDescription = ({
  className,
  ...props
}: StyledProps<ComponentProps<typeof BaseAlertDialog.Description>>) => (
  <BaseAlertDialog.Description {...props} className={cx(styles.description, className)} />
);

export const AlertDialogActions = ({ className, ...props }: ComponentProps<'div'>) => (
  <div {...props} className={cx(styles.actions, className)} />
);
