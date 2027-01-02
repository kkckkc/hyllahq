import { Select as BaseSelect } from '@base-ui/react/select';
import type { ComponentProps, CSSProperties, ReactNode } from 'react';
import { cx, type Size, type StyledProps } from './cx';
import { CheckIcon, ChevronDownIcon } from './icons';
import styles from './Select.module.css';

export const Select = BaseSelect.Root;
export const SelectGroup = BaseSelect.Group;

export const SelectTrigger = ({
  size = 'md',
  placeholder,
  label,
  className,
  ...props
}: StyledProps<ComponentProps<typeof BaseSelect.Trigger>> & {
  size?: Size;
  placeholder?: ReactNode;
  /** A caption shown inside the trigger, before the selected value */
  label?: ReactNode;
}) => (
  <BaseSelect.Trigger {...props} className={cx(styles.trigger, className)} data-size={size}>
    {label && <span className={styles.label}>{label}</span>}
    <BaseSelect.Value className={styles.value} placeholder={placeholder} />
    <BaseSelect.Icon className={styles.icon}>
      <ChevronDownIcon />
    </BaseSelect.Icon>
  </BaseSelect.Trigger>
);

export const SelectContent = ({ children }: { children: ReactNode }) => (
  <BaseSelect.Portal>
    <BaseSelect.Positioner
      className={styles.positioner}
      sideOffset={4}
      alignItemWithTrigger={false}
    >
      <BaseSelect.Popup className={styles.popup}>{children}</BaseSelect.Popup>
    </BaseSelect.Positioner>
  </BaseSelect.Portal>
);

export const SelectItem = ({
  className,
  children,
  nested = false,
  ...props
}: StyledProps<ComponentProps<typeof BaseSelect.Item>> & {
  /** Indents the item, as one that belongs to the item above; a number is how many levels deep */
  nested?: boolean | number;
}) => (
  <BaseSelect.Item
    style={{ '--select-level': Number(nested) } as CSSProperties}
    {...props}
    className={cx(styles.item, className)}
    data-nested={nested ? '' : undefined}
  >
    <BaseSelect.ItemText>{children}</BaseSelect.ItemText>
    <BaseSelect.ItemIndicator className={styles.indicator}>
      <CheckIcon />
    </BaseSelect.ItemIndicator>
  </BaseSelect.Item>
);

export const SelectGroupLabel = ({
  className,
  ...props
}: StyledProps<ComponentProps<typeof BaseSelect.GroupLabel>>) => (
  <BaseSelect.GroupLabel {...props} className={cx(styles.groupLabel, className)} />
);
