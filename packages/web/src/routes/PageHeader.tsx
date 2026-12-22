import type { ReactNode } from 'react';
import styles from './PageHeader.module.css';

/** The heading of a screen: a small section label, the title, a summary and the actions. */
export const PageHeader = ({
  eyebrow,
  title,
  subtitle,
  children
}: {
  eyebrow: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  children?: ReactNode;
}) => (
  <header className={styles.header}>
    <div className={styles.titles}>
      <div className={styles.eyebrow}>{eyebrow}</div>
      <h1 className={styles.title}>{title}</h1>
      {subtitle && <p className={styles.subtitle}>{subtitle}</p>}
    </div>
    {children && <div className={styles.actions}>{children}</div>}
  </header>
);
