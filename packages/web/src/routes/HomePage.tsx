import { format, t } from '../i18n/i18n';
import { useQuery } from '@tanstack/react-query';
import { currentUserQuery } from '../auth/session';
import { useCanSomewhere } from '../auth/workspaceAccess';
import { CompletenessHeatmap } from '../completeness/CompletenessHeatmap';
import { AttentionCards } from '../home/AttentionCards';
import { ChannelHealth } from '../home/ChannelHealth';
import homeStyles from '../home/Home.module.css';
import { RecentActivity } from '../home/RecentActivity';
import styles from './HomePage.module.css';
import { PageHeader } from './PageHeader';

const greeting = (hour: number) =>
  hour >= 5 && hour < 12
    ? t('routes.goodMorning')
    : hour >= 12 && hour < 18
      ? t('routes.goodAfternoon')
      : t('routes.goodEvening');

/** Where a user starts: what waits for them, how ready the catalog is and what changed. */
export const HomePage = () => {
  const user = useQuery(currentUserQuery);
  const now = new Date();
  const name = user.data?.display_name;
  const viewsData = useCanSomewhere('data.view');
  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('navigation.home')}
        title={name ? `${greeting(format().hour(now))}, ${name}` : greeting(format().hour(now))}
        subtitle={`${format().weekday(now)} ${format().dayMonth(now)}`}
      />
      {viewsData && <AttentionCards />}
      <CompletenessHeatmap />
      <div className={homeStyles.columns}>
        {viewsData && <ChannelHealth />}
        <RecentActivity />
      </div>
    </div>
  );
};
