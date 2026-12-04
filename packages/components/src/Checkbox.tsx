import { Checkbox as BaseCheckbox } from '@base-ui/react/checkbox';
import type { ComponentProps, ReactNode } from 'react';
import styles from './Checkbox.module.css';
import { cx, type Size, type StyledProps } from './cx';
import { CheckIcon, MinusIcon } from './icons';

export type CheckboxProps = StyledProps<ComponentProps<typeof BaseCheckbox.Root>> & {
  size?: Size;
  children?: ReactNode;
};

export const Checkbox = ({ size = 'md', className, children, ...props }: CheckboxProps) => {
  const checkbox = (
    <BaseCheckbox.Root {...props} className={cx(styles.checkbox, className)} data-size={size}>
      <BaseCheckbox.Indicator className={styles.indicator}>
        {props.indeterminate ? <MinusIcon /> : <CheckIcon />}
      </BaseCheckbox.Indicator>
    </BaseCheckbox.Root>
  );
  if (!children) return checkbox;
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: Base UI renders the input inside the label
    <label className={styles.label}>
      {checkbox}
      {children}
    </label>
  );
};
