import { format } from '../i18n/i18n';
import styles from './FacetPanel.module.css';

/** One value that can be chosen on its own: choosing it again takes it away. */
export const Choice = ({
  label,
  count,
  chosen,
  onChoose
}: {
  label: string;
  /** Left out for a choice that is not counted */
  count?: number;
  chosen: boolean;
  onChoose: (chosen: boolean) => void;
}) => (
  <button
    type="button"
    className={styles.value}
    aria-pressed={chosen}
    data-empty={count === 0 && !chosen}
    onClick={() => onChoose(!chosen)}
  >
    <span className={styles.name}>{label}</span>
    {count !== undefined && <span className={styles.count}>{format().number(count)}</span>}
  </button>
);
