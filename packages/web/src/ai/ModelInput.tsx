import { t } from '../i18n/i18n';
import styles from './Ai.module.css';
import { inputText } from './aiFormat';

export const ModelInput = ({ input }: { input: unknown }) => (
  <details className={styles.input}>
    <summary>{t('ai.whatTheModelWasGiven')}</summary>
    <pre>{inputText(input)}</pre>
  </details>
);
