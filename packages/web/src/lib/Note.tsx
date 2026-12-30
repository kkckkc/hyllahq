import type { ComponentProps, ReactNode } from 'react';
import styles from './Note.module.css';

/** Something to know about what is around it: `info` explains, the others ask for attention. */
export const Note = ({
  tone = 'info',
  action,
  children,
  ...props
}: Omit<ComponentProps<'div'>, 'className'> & {
  tone?: 'info' | 'warn' | 'bad';
  /** What can be done about it, at its end */
  action?: ReactNode;
}) => (
  <div {...props} className={styles.note} data-tone={tone}>
    <div className={styles.text}>{children}</div>
    {action && <div className={styles.action}>{action}</div>}
  </div>
);
