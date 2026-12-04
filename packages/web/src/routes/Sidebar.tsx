import { Brand } from './Brand';
import styles from './Sidebar.module.css';
import { UserSection } from './UserSection';

export const Sidebar = () => (
  <div className={styles.sidebar}>
    <div className={styles.brand}>
      <Brand />
    </div>
    <nav aria-label="Main" className={styles.menu}>
      Menu
    </nav>
    <UserSection />
  </div>
);
