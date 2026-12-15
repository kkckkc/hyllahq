import { Outlet } from '@tanstack/react-router';
import { CommandPaletteShortcut } from '../search/CommandPaletteShortcut';
import styles from './AppShell.module.css';
import { Sidebar } from './Sidebar';
import { useSidebarCollapsed } from './useSidebarCollapsed';

export const AppShell = () => {
  const { collapsed } = useSidebarCollapsed();
  return (
    <div className={styles.shell} data-collapsed={collapsed ? 'true' : undefined}>
      <Sidebar />
      <div className={styles.column}>
        <CommandPaletteShortcut />
        <main className={styles.main}>
          <Outlet />
        </main>
      </div>
    </div>
  );
};
