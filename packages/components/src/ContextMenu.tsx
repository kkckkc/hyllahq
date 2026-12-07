import { ContextMenu as BaseContextMenu } from '@base-ui/react/context-menu';
import type { ComponentProps, ReactNode } from 'react';
import { cx, type Size, type StyledProps } from './cx';
import styles from './Menu.module.css';

export const ContextMenu = BaseContextMenu.Root;
/** The area that opens the menu on right-click. Use `render` to put it on an existing element. */
export const ContextMenuTrigger = BaseContextMenu.Trigger;

export const ContextMenuContent = ({
  size = 'md',
  className,
  ...props
}: StyledProps<ComponentProps<typeof BaseContextMenu.Popup>> & { size?: Size }) => (
  <BaseContextMenu.Portal>
    <BaseContextMenu.Positioner className={styles.positioner}>
      <BaseContextMenu.Popup {...props} className={cx(styles.popup, className)} data-size={size} />
    </BaseContextMenu.Positioner>
  </BaseContextMenu.Portal>
);

export const ContextMenuItem = ({
  tone,
  icon,
  className,
  children,
  ...props
}: StyledProps<ComponentProps<typeof BaseContextMenu.Item>> & {
  /** `danger` colours the entry red, for destructive actions */
  tone?: 'danger';
  /** Shown before the text. Entries without one line up with those that have one. */
  icon?: ReactNode;
}) => (
  <BaseContextMenu.Item {...props} className={cx(styles.item, className)} data-tone={tone}>
    {icon && <span className={styles.icon}>{icon}</span>}
    {children}
  </BaseContextMenu.Item>
);

export const ContextMenuSeparator = ({
  className,
  ...props
}: StyledProps<ComponentProps<typeof BaseContextMenu.Separator>>) => (
  <BaseContextMenu.Separator {...props} className={cx(styles.separator, className)} />
);
