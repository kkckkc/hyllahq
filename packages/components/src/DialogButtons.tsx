import { Button, type ButtonProps } from './Button';
import { cx } from './cx';
import styles from './DialogButtons.module.css';

/**
 * The buttons of `DialogActions` and `AlertDialogActions`. Each stands for a role, so that an action
 * looks the same in every dialog. Order: remove, cancel, secondary, confirm.
 */
type DialogButtonProps = Omit<ButtonProps, 'variant' | 'tone' | 'size'>;

/**
 * What the dialog is for, placed last; also the only action of a dialog (Close, Done). Pass
 * `type="submit"` in a `DialogForm`, and `destructive` when something is lost: delete, merge,
 * discard. What can be reversed, such as archiving, is not destructive.
 */
export const DialogConfirm = ({
  destructive = false,
  ...props
}: DialogButtonProps & { destructive?: boolean }) => (
  <Button type="button" {...props} tone={destructive ? 'danger' : 'primary'} />
);

/** An alternative to the confirm action or a step on the way: Preview, Save as draft, Back. */
export const DialogSecondary = (props: DialogButtonProps) => (
  <Button type="button" {...props} variant="outline" tone="neutral" />
);

/** Leaves the dialog without doing anything: Cancel, or Close beside another action. */
export const DialogCancel = (props: DialogButtonProps) => (
  <Button type="button" {...props} variant="ghost" tone="neutral" />
);

/** Removes what the dialog edits. Placed first, and set apart from the other actions. */
export const DialogRemove = ({ className, ...props }: DialogButtonProps) => (
  <Button
    type="button"
    {...props}
    variant="ghost"
    tone="danger"
    className={cx(styles.remove, className)}
  />
);
