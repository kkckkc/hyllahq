import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { format, t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { categoryStatsQuery } from './categoryQueries';
import styles from './CategoryStats.module.css';

/** What a category holds: its products, variants and the products that are incomplete. */
export const CategoryStats = ({ categoryId }: { categoryId: string }) => {
  const workspace = useWorkspaceId();
  const stats = useQuery(categoryStatsQuery(workspace, categoryId)).data;
  if (!stats) return null;
  const { entity_type_id: entityTypeId, incomplete_channel: channel } = stats;
  const incompleteLocale = stats.incomplete_locale;

  const tile = (label: string, count: number, detail: string, tone?: 'warning') => (
    <>
      <span className={styles.label}>{label}</span>
      <span className={styles.count} data-tone={tone}>
        {format().number(count)}
      </span>
      <span className={styles.detail}>{detail}</span>
    </>
  );

  return (
    <div className={styles.tiles}>
      <div className={styles.tile}>
        {tile(t('categories.statProducts'), stats.products, t('categories.statProductsDetail'))}
      </div>
      <div className={styles.tile}>
        {tile(t('categories.statVariants'), stats.variants, t('categories.statVariantsDetail'))}
      </div>
      {stats.incomplete > 0 && entityTypeId && channel && incompleteLocale !== null ? (
        <Link
          className={styles.tile}
          data-link
          to="/$workspace/catalog/$entityTypeId"
          params={{ workspace, entityTypeId }}
          search={{
            categories: [categoryId],
            completenessChannel: channel,
            completenessLocale: incompleteLocale,
            incomplete: true
          }}
        >
          {tile(
            t('categories.statIncomplete'),
            stats.incomplete,
            t('categories.statIncompleteDetail'),
            'warning'
          )}
        </Link>
      ) : (
        <div className={styles.tile}>
          {tile(
            t('categories.statIncomplete'),
            stats.incomplete,
            t('categories.statIncompleteDetail')
          )}
        </div>
      )}
    </div>
  );
};
