import { Outlet } from '@tanstack/react-router';
import { CommandPaletteShortcut } from '../search/CommandPaletteShortcut';
import styles from './AppShell.module.css';
import { Sidebar } from './Sidebar';

export const AppShell = () => (
  <div className={styles.shell}>
    <Sidebar />
    <div className={styles.column}>
      <CommandPaletteShortcut />
      <main className={styles.main}>
        <Outlet />
      </main>
    </div>
  </div>
);
