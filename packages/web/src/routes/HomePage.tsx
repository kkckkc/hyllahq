import styles from './HomePage.module.css';

const Placeholder = ({ label, className }: { label: string; className?: string | undefined }) => (
  <div className={`${styles.placeholder} ${className ?? ''}`}>{label}</div>
);

/** The outline of the main screen. Replace the placeholders as features are built. */
export const HomePage = () => (
  <>
    <div className={styles.toolbar}>
      <Placeholder label="Search and actions" className={styles.grow} />
    </div>
    <header className={styles.header}>
      <h1 className={styles.title}>Welcome</h1>
      <Placeholder label="Views" />
    </header>
    <div className={styles.body}>
      <Placeholder label="Filters" />
      <Placeholder label="Content" className={styles.grow} />
    </div>
  </>
);
