import { useQuery } from '@tanstack/react-query';
import { currentUserQuery } from '../auth/session';
import { CompletenessHeatmap } from '../completeness/CompletenessHeatmap';
import styles from './HomePage.module.css';
import { PageHeader } from './PageHeader';

const greeting = (hour: number) =>
  hour >= 5 && hour < 12
    ? 'Good morning'
    : hour >= 12 && hour < 18
      ? 'Good afternoon'
      : 'Good evening';

/** Where a user starts: how ready the catalog is. */
export const HomePage = () => {
  const user = useQuery(currentUserQuery);
  const now = new Date();
  const name = user.data?.display_name;
  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow="Home"
        title={name ? `${greeting(now.getHours())}, ${name}` : greeting(now.getHours())}
        subtitle={now.toLocaleDateString(undefined, {
          weekday: 'long',
          day: 'numeric',
          month: 'long'
        })}
      />
      <CompletenessHeatmap />
    </div>
  );
};
