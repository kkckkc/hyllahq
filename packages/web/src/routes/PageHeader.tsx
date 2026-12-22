import type { ReactNode } from 'react';
import styles from './PageHeader.module.css';

/** The heading of a screen: a small section label, the title, a summary and the actions. */
export const PageHeader = ({
  eyebrow,
  title,
  subtitle,
  align,
  children
}: {
  eyebrow: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  /** Where the actions sit beside the titles: at the bottom unless `center`. */
  align?: 'center';
  children?: ReactNode;
}) => (
  <header className={styles.header} data-align={align}>
    <div className={styles.titles}>
      <div className={styles.eyebrow}>{eyebrow}</div>
      <h1 className={styles.title}>{title}</h1>
      {subtitle && <div className={styles.subtitle}>{subtitle}</div>}
    </div>
    {children && <div className={styles.actions}>{children}</div>}
  </header>
);
