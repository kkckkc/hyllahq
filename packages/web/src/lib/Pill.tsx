import type { ReactNode } from 'react';
import styles from './Pill.module.css';

/** A word or two that sets something apart, such as what kind it is or how far it has come. */
export const Pill = ({
  tone,
  children
}: {
  tone?: 'info' | 'good' | 'warn' | 'bad' | 'special' | undefined;
  children: ReactNode;
}) => (
  <span className={styles.pill} data-tone={tone}>
    {children}
  </span>
);
