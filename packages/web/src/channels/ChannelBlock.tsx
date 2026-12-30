import { Button } from '@hyllahq/components/Button';
import { type ReactNode, useId } from 'react';
import { t } from '../i18n/i18n';
import styles from './ChannelOverview.module.css';

/** One group of the settings of a channel, with what opens them for editing. */
export const ChannelBlock = ({
  title,
  action = t('common.edit'),
  full = false,
  onEdit,
  actions,
  children
}: {
  title: string;
  action?: string;
  /** Whether it takes a row of its own */
  full?: boolean;
  /** Left out for who cannot change it */
  onEdit?: (() => void) | undefined;
  /** Buttons that take the place of the one for editing */
  actions?: ReactNode;
  children: ReactNode;
}) => {
  const id = useId();
  return (
    <section aria-labelledby={id} className={styles.panel} data-full={full || undefined}>
      <div className={styles.blockHead}>
        <h2 id={id}>{title}</h2>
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
