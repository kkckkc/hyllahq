import type { ComponentProps } from 'react';
import { cx, type Size } from './cx';
import styles from './Table.module.css';

type Align = 'start' | 'end';

export const Table = ({
  size = 'md',
  className,
  ...props
}: ComponentProps<'table'> & { size?: Size }) => (
  <div className={styles.container}>
    <table {...props} className={cx(styles.table, className)} data-size={size} />
  </div>
);

export const TableCaption = ({ className, ...props }: ComponentProps<'caption'>) => (
  <caption {...props} className={cx(styles.caption, className)} />
);

export const TableHeader = ({ className, ...props }: ComponentProps<'thead'>) => (
  <thead {...props} className={cx(styles.header, className)} />
);

export const TableBody = ({ className, ...props }: ComponentProps<'tbody'>) => (
  <tbody {...props} className={cx(styles.body, className)} />
);

export const TableRow = ({ className, ...props }: ComponentProps<'tr'>) => (
  <tr {...props} className={cx(styles.row, className)} />
);

export const TableHead = ({
  align = 'start',
  className,
  ...props
}: Omit<ComponentProps<'th'>, 'align'> & { align?: Align }) => (
  <th scope="col" {...props} className={cx(styles.head, className)} data-align={align} />
);

export const TableCell = ({
  align = 'start',
  className,
  ...props
}: Omit<ComponentProps<'td'>, 'align'> & { align?: Align }) => (
  <td {...props} className={cx(styles.cell, className)} data-align={align} />
);
