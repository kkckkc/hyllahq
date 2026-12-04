import { Outlet } from '@tanstack/react-router';
import styles from './AppShell.module.css';
import { Sidebar } from './Sidebar';

export const AppShell = () => (
  <div className={styles.shell}>
    <Sidebar />
    <main className={styles.main}>
      <Outlet />
    </main>
  </div>
);
