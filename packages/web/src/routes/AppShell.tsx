import { Outlet } from '@tanstack/react-router';
import { SearchBar } from '../search/SearchBar';
import styles from './AppShell.module.css';
import { Sidebar } from './Sidebar';

export const AppShell = () => (
  <div className={styles.shell}>
    <Sidebar />
    <div className={styles.column}>
      <SearchBar />
      <main className={styles.main}>
        <Outlet />
      </main>
    </div>
  </div>
);
