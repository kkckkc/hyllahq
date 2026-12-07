import styles from './HomePage.module.css';
import { PageHeader } from './PageHeader';

const Placeholder = ({ label, className }: { label: string; className?: string | undefined }) => (
  <div className={`${styles.placeholder} ${className ?? ''}`}>{label}</div>
);

/** The outline of the main screen. Replace the placeholders as features are built. */
export const HomePage = ({ title = 'Products' }: { title?: string }) => (
  <>
    <div className={styles.toolbar}>
      <Placeholder label="Search and actions" className={styles.grow} />
    </div>
    <div className={styles.page}>
      <PageHeader eyebrow="Catalog" title={title}>
        <Placeholder label="Views" />
      </PageHeader>
      <Placeholder label="Filters" />
      <div className={styles.card}>
        <div className={styles.cardHeader}>{title}</div>
        <Placeholder label="Content" className={styles.fill} />
      </div>
    </div>
  </>
);
