import { Menu as BaseMenu } from '@base-ui/react/menu';
import type { ComponentProps, ReactNode } from 'react';
import { cx, type Size, type StyledProps } from './cx';
import { CheckIcon, ChevronRightIcon } from './icons';
import styles from './Menu.module.css';

export const Menu = BaseMenu.Root;
export const MenuTrigger = BaseMenu.Trigger;
export const MenuGroup = BaseMenu.Group;
export const MenuRadioGroup = BaseMenu.RadioGroup;
export const Submenu = BaseMenu.SubmenuRoot;

type PositionerProps = ComponentProps<typeof BaseMenu.Positioner>;

export const MenuContent = ({
  size = 'md',
  side,
  align = 'start',
  className,
  ...props
}: StyledProps<ComponentProps<typeof BaseMenu.Popup>> & {
  size?: Size;
  side?: PositionerProps['side'];
  align?: PositionerProps['align'];
}) => (
  <BaseMenu.Portal>
    <BaseMenu.Positioner className={styles.positioner} side={side} align={align} sideOffset={4}>
      <BaseMenu.Popup {...props} className={cx(styles.popup, className)} data-size={size} />
    </BaseMenu.Positioner>
  </BaseMenu.Portal>
);

export const MenuItem = ({
  tone,
  icon,
  className,
  children,
  ...props
}: StyledProps<ComponentProps<typeof BaseMenu.Item>> & {
  /** `danger` colours the entry red, for destructive actions */
  tone?: 'danger';
  /** Shown before the text. Entries without one line up with those that have one. */
  icon?: ReactNode;
}) => (
  <BaseMenu.Item {...props} className={cx(styles.item, className)} data-tone={tone}>
    {icon && <span className={styles.icon}>{icon}</span>}
    {children}
  </BaseMenu.Item>
);

export const MenuCheckboxItem = ({
  className,
  children,
  ...props
}: StyledProps<ComponentProps<typeof BaseMenu.CheckboxItem>>) => (
  <BaseMenu.CheckboxItem {...props} className={cx(styles.item, className)}>
    <BaseMenu.CheckboxItemIndicator className={styles.indicator}>
      <CheckIcon />
    </BaseMenu.CheckboxItemIndicator>
    {children}
  </BaseMenu.CheckboxItem>
);

export const MenuRadioItem = ({
  className,
  children,
  ...props
}: StyledProps<ComponentProps<typeof BaseMenu.RadioItem>>) => (
  <BaseMenu.RadioItem {...props} className={cx(styles.item, className)}>
    <BaseMenu.RadioItemIndicator className={styles.indicator}>
      <CheckIcon />
    </BaseMenu.RadioItemIndicator>
    {children}
  </BaseMenu.RadioItem>
);

export const SubmenuTrigger = ({
  icon,
  className,
  children,
  ...props
}: StyledProps<ComponentProps<typeof BaseMenu.SubmenuTrigger>> & { icon?: ReactNode }) => (
  <BaseMenu.SubmenuTrigger {...props} className={cx(styles.item, className)}>
    {icon && <span className={styles.icon}>{icon}</span>}
    {children}
    <span className={styles.indicator}>
      <ChevronRightIcon />
    </span>
  </BaseMenu.SubmenuTrigger>
);

export const MenuGroupLabel = ({
  className,
  ...props
}: StyledProps<ComponentProps<typeof BaseMenu.GroupLabel>>) => (
  <BaseMenu.GroupLabel {...props} className={cx(styles.groupLabel, className)} />
);

export const MenuSeparator = ({
  className,
  ...props
}: StyledProps<ComponentProps<typeof BaseMenu.Separator>>) => (
  <BaseMenu.Separator {...props} className={cx(styles.separator, className)} />
);
