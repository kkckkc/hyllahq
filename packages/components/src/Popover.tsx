import { Popover as BasePopover } from '@base-ui/react/popover';
import type { ComponentProps } from 'react';
import { cx, type Size, type StyledProps } from './cx';
import styles from './Popover.module.css';

export const Popover = BasePopover.Root;
export const PopoverTrigger = BasePopover.Trigger;
export const PopoverClose = BasePopover.Close;

type PositionerProps = ComponentProps<typeof BasePopover.Positioner>;

export const PopoverContent = ({
  size = 'md',
  side = 'bottom',
  align = 'center',
  className,
  ...props
}: StyledProps<ComponentProps<typeof BasePopover.Popup>> & {
  size?: Size;
  side?: PositionerProps['side'];
  align?: PositionerProps['align'];
}) => (
  <BasePopover.Portal>
    <BasePopover.Positioner className={styles.positioner} side={side} align={align} sideOffset={6}>
      <BasePopover.Popup {...props} className={cx(styles.popup, className)} data-size={size} />
    </BasePopover.Positioner>
  </BasePopover.Portal>
);

export const PopoverTitle = ({
  className,
  ...props
}: StyledProps<ComponentProps<typeof BasePopover.Title>>) => (
  <BasePopover.Title {...props} className={cx(styles.title, className)} />
);

export const PopoverDescription = ({
  className,
  ...props
}: StyledProps<ComponentProps<typeof BasePopover.Description>>) => (
  <BasePopover.Description {...props} className={cx(styles.description, className)} />
);
