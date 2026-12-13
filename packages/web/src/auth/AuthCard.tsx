import type { ReactNode } from 'react';
import { version } from '../../package.json';
import { Brand } from '../routes/Brand';
import styles from './LoginScreen.module.css';

/** The centred card of the pages shown before signing in. */
export const AuthCard = ({
  title,
  status,
  children
}: {
  title: string;
  /** Shown next to the host name when given */
  status?: 'online' | 'offline' | 'checking';
  children: ReactNode;
}) => (
  <main className={styles.screen}>
    <div className={styles.card}>
      <header className={styles.header}>
        <Brand />
        <div>
          <h1 className={styles.title}>{title}</h1>
          <div className={styles.server}>
            {status && <span className={styles.status} data-status={status} aria-hidden="true" />}
            {window.location.host}
          </div>
        </div>
      </header>
      {children}
    </div>
    <span className={styles.version}>v{version}</span>
  </main>
);
