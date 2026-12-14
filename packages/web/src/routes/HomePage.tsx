import { format, t } from '../i18n/i18n';
import { useQuery } from '@tanstack/react-query';
import { currentUserQuery } from '../auth/session';
import { CompletenessHeatmap } from '../completeness/CompletenessHeatmap';
import styles from './HomePage.module.css';
import { PageHeader } from './PageHeader';

const greeting = (hour: number) =>
  hour >= 5 && hour < 12
    ? t('routes.goodMorning')
    : hour >= 12 && hour < 18
      ? t('routes.goodAfternoon')
      : t('routes.goodEvening');

/** Where a user starts: how ready the catalog is. */
export const HomePage = () => {
  const user = useQuery(currentUserQuery);
  const now = new Date();
  const name = user.data?.display_name;
  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('navigation.home')}
        title={name ? `${greeting(format().hour(now))}, ${name}` : greeting(format().hour(now))}
        subtitle={`${format().weekday(now)} ${format().dayMonth(now)}`}
      />
      <CompletenessHeatmap />
    </div>
  );
};
