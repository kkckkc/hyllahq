import { Switch as BaseSwitch } from '@base-ui/react/switch';
import type { ComponentProps, ReactNode } from 'react';
import { cx, type Size, type StyledProps } from './cx';
import styles from './Switch.module.css';

export type SwitchProps = StyledProps<ComponentProps<typeof BaseSwitch.Root>> & {
  size?: Size;
  children?: ReactNode;
  /** Secondary text after the label, always dimmer than it */
  description?: ReactNode;
};

export const Switch = ({
  size = 'md',
  className,
  children,
  description,
  ...props
}: SwitchProps) => {
  const control = (
    <BaseSwitch.Root {...props} className={cx(styles.switch, className)} data-size={size}>
      <BaseSwitch.Thumb className={styles.thumb} />
    </BaseSwitch.Root>
  );
  if (!children) return control;
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: Base UI renders the input inside the label
    <label className={styles.label}>
      <span className={styles.text}>
        {children}
        {description && <span className={styles.description}> {description}</span>}
      </span>
      {control}
    </label>
  );
};
