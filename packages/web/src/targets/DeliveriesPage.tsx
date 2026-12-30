import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { PageHeader } from '../routes/PageHeader';
import styles from './Targets.module.css';
import { TargetsTable } from './TargetsTable';
import { useChannelTargets } from './targetQueries';

/** The targets of every channel. They are made and changed where they belong: in their channel. */
export const DeliveriesPage = () => {
  const { channels, error, loaded } = useChannelTargets({ polled: true });
  const targets = channels.flatMap(({ channel, targets: own }) =>
    own.map(target => ({ channel, target }))
  );
  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('common.dataInOut')}
        title={t('targets.title')}
        subtitle={t('targets.subtitle')}
      />
      {error && <p role="alert">{errorMessage(error)}</p>}
      {loaded && targets.length === 0 && <p className={styles.muted}>{t('targets.none')}</p>}
      {targets.length > 0 && <TargetsTable targets={targets} withChannel />}
    </div>
  );
};
