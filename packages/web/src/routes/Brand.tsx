import { t } from '../i18n/i18n';
import styles from './Brand.module.css';

export const Brand = () => (
  <div className={styles.brand}>
    <span className={styles.logo} aria-hidden="true">
      H
    </span>
    {t('routes.hyllahq')}
  </div>
);
