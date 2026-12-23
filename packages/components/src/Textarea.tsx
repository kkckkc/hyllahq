import type { ComponentProps } from 'react';
import { cx, type Size, type StyledProps } from './cx';
import styles from './Textarea.module.css';

export type TextareaProps = Omit<StyledProps<ComponentProps<'textarea'>>, 'size'> & {
  size?: Size;
};

export const Textarea = ({ size = 'md', className, rows = 3, ...props }: TextareaProps) => (
  <textarea
    {...props}
    rows={rows}
    className={cx(styles.textarea, className)}
    data-size={size}
    data-disabled={props.disabled ? '' : undefined}
  />
);
