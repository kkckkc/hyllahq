import type { SettingSource } from '@hyllahq/api-types/channelsContract';
import { useId } from 'react';
import { t } from '../i18n/i18n';
import styles from './ChannelsPage.module.css';

/** Whether the channel follows its catalog, and what that gives it, or has its own. */
export const SettingSourceField = ({
  label,
  value,
  ofCatalog,
  onChange
}: {
  /** What the choice is about, such as the languages */
  label: string;
  value: SettingSource;
  /** What the catalog has, in words */
  ofCatalog: string;
  onChange: (source: SettingSource) => void;
}) => {
  const name = useId();
  const choices = [
    { source: 'catalog', title: t('channels.fromCatalog'), text: ofCatalog },
    { source: 'channel', title: t('channels.ofChannel'), text: t('channels.ofChannelText') }
  ] as const;
  return (
    <div role="radiogroup" aria-label={label} className={styles.modes}>
      {choices.map(({ source, title, text }) => (
        <label key={source} className={styles.mode}>
          <input
            type="radio"
            name={name}
            value={source}
            checked={value === source}
            onChange={() => onChange(source)}
          />
          <span>
            <strong>{title}</strong>
            <span className={styles.muted}>{text}</span>
          </span>
        </label>
      ))}
    </div>
  );
};
