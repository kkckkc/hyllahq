import { Button } from '@hyllahq/components/Button';
import { type ReactNode, useId } from 'react';
import { t } from '../i18n/i18n';
import styles from './ChannelOverview.module.css';

/** One group of the settings of a channel, with what opens them for editing. */
export const ChannelBlock = ({
  title,
  text,
  action = t('common.edit'),
  onEdit,
  actions,
  children
}: {
  title: string;
  /** What it is for, beside the title */
  text?: string;
  action?: string;
  /** Left out for who cannot change it */
  onEdit?: (() => void) | undefined;
  /** Buttons that take the place of the one for editing */
  actions?: ReactNode;
  children: ReactNode;
}) => {
  const id = useId();
  return (
    <section aria-labelledby={id} className={styles.panel}>
      <div className={styles.blockHead}>
        <h2 id={id}>{title}</h2>
        {text !== undefined && <p className={styles.blockText}>{text}</p>}
        {onEdit && (
          <Button
            variant="outline"
            tone="neutral"
            size="sm"
            aria-label={`${action}: ${title}`}
            onClick={onEdit}
          >
            {action}
          </Button>
        )}
        {actions && <div className={styles.actions}>{actions}</div>}
      </div>
      {children}
    </section>
  );
};
