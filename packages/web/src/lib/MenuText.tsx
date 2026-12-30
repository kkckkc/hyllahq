import styles from './MenuText.module.css';

/** What an item of a menu does, with a line that explains it. */
export const MenuText = ({ text, hint }: { text: string; hint: string }) => (
  <span className={styles.text}>
    <span>{text}</span>
    <span className={styles.hint}>{hint}</span>
  </span>
);
