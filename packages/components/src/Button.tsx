import { Button as BaseButton } from '@base-ui/react/button';
import type { ComponentProps } from 'react';
import styles from './Button.module.css';
import { cx, type Size, type StyledProps, type Tone } from './cx';

export type ButtonProps = StyledProps<ComponentProps<typeof BaseButton>> & {
  variant?: 'solid' | 'outline' | 'ghost';
  tone?: Tone;
  size?: Size;
};

export const Button = ({
  variant = 'solid',
  tone = 'primary',
  size = 'md',
  className,
  ...props
}: ButtonProps) => (
  <BaseButton
    {...props}
    className={cx(styles.button, className)}
    data-variant={variant}
    data-tone={tone}
    data-size={size}
  />
);
