import { Dialog as BaseDialog } from '@base-ui/react/dialog';
import type { ComponentProps } from 'react';
import { cx, type Size, type StyledProps } from './cx';
import { Form } from './Form';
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

/** The title and description, on their own band at the top. */
export const DialogHeader = ({ className, ...props }: ComponentProps<'div'>) => (
  <div {...props} className={cx(styles.header, className)} />
);

/** The content between header and actions. It scrolls when the dialog gets too tall. */
export const DialogBody = ({ className, ...props }: ComponentProps<'div'>) => (
  <div {...props} className={cx(styles.body, className)} />
);

/** A form that holds a `DialogBody` and `DialogActions`, so Enter submits from any field. */
export const DialogForm = ({ className, ...props }: StyledProps<ComponentProps<typeof Form>>) => (
  <Form {...props} spacing="compact" className={cx(styles.form, className)} />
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
