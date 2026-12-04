import { Input as BaseInput } from '@base-ui/react/input';
import type { ComponentProps } from 'react';
import { cx, type Size, type StyledProps } from './cx';
import styles from './Input.module.css';

export type InputProps = Omit<StyledProps<ComponentProps<typeof BaseInput>>, 'size'> & {
  variant?: 'outline' | 'filled';
  size?: Size;
};

export const Input = ({ variant = 'outline', size = 'md', className, ...props }: InputProps) => (
  <BaseInput
    {...props}
    className={cx(styles.input, className)}
    data-variant={variant}
    data-size={size}
  />
);
