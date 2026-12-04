import { Tabs as BaseTabs } from '@base-ui/react/tabs';
import type { ComponentProps } from 'react';
import { cx, type Size, type StyledProps } from './cx';
import styles from './Tabs.module.css';

export const Tabs = ({
  variant = 'underline',
  size = 'md',
  className,
  ...props
}: StyledProps<ComponentProps<typeof BaseTabs.Root>> & {
  variant?: 'underline' | 'pill';
  size?: Size;
}) => (
  <BaseTabs.Root
    {...props}
    className={cx(styles.tabs, className)}
    data-variant={variant}
    data-size={size}
  />
);

export const TabsList = ({
  className,
  children,
  ...props
}: StyledProps<ComponentProps<typeof BaseTabs.List>>) => (
  <BaseTabs.List {...props} className={cx(styles.list, className)}>
    {children}
    <BaseTabs.Indicator className={styles.indicator} />
  </BaseTabs.List>
);

export const Tab = ({ className, ...props }: StyledProps<ComponentProps<typeof BaseTabs.Tab>>) => (
  <BaseTabs.Tab {...props} className={cx(styles.tab, className)} />
);

export const TabsPanel = ({
  className,
  ...props
}: StyledProps<ComponentProps<typeof BaseTabs.Panel>>) => (
  <BaseTabs.Panel {...props} className={cx(styles.panel, className)} />
);
