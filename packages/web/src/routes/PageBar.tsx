import type { ReactNode } from 'react';
import styles from './PageBar.module.css';

/**
 * The bar across the top of a list screen: the search field at the start, the actions at the end
 * and, below them, anything that needs a decision (`children`).
 */
export const PageBar = ({
  start,
  search,
  children,
  below
}: {
  /** What comes before the search field, such as a button that opens filters */
  start?: ReactNode;
  search?: ReactNode;
  /** The actions, such as buttons and a dropdown */
  children?: ReactNode;
  below?: ReactNode;
}) => (
  <div className={styles.bar}>
    <div className={styles.row}>
      {start}
      {search && <div className={styles.search}>{search}</div>}
      {children}
    </div>
    {below}
  </div>
);
