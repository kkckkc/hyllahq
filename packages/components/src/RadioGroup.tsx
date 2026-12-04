import { Radio as BaseRadio } from '@base-ui/react/radio';
import { RadioGroup as BaseRadioGroup } from '@base-ui/react/radio-group';
import type { ComponentProps, ReactNode } from 'react';
import { cx, type Size, type StyledProps } from './cx';
import styles from './RadioGroup.module.css';

export const RadioGroup = ({
  orientation = 'column',
  className,
  ...props
}: StyledProps<ComponentProps<typeof BaseRadioGroup>> & { orientation?: 'column' | 'row' }) => (
  <BaseRadioGroup
    {...props}
    className={cx(styles.group, className)}
    data-orientation={orientation}
  />
);

export type RadioProps = StyledProps<ComponentProps<typeof BaseRadio.Root>> & {
  size?: Size;
  children?: ReactNode;
};

export const Radio = ({ size = 'md', className, children, ...props }: RadioProps) => {
  const radio = (
    <BaseRadio.Root {...props} className={cx(styles.radio, className)} data-size={size}>
      <BaseRadio.Indicator className={styles.indicator} />
    </BaseRadio.Root>
  );
  if (!children) return radio;
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: Base UI renders the input inside the label
    <label className={styles.label}>
      {radio}
      {children}
    </label>
  );
};
