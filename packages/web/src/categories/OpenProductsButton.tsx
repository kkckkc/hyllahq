import { Button } from '@hyllahq/components/Button';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { categoryStatsQuery } from './categoryQueries';

/** Opens the records of a category in the record list, with how many there are. */
export const OpenProductsButton = ({ categoryId }: { categoryId: string }) => {
  const workspace = useWorkspaceId();
  const stats = useQuery(categoryStatsQuery(workspace, categoryId)).data;
  if (!stats?.entity_type_id || stats.products === 0) return null;
  return (
    <Button
      variant="outline"
      tone="neutral"
      size="sm"
      nativeButton={false}
      render={
        <Link
          to="/$workspace/catalog/$entityTypeId"
          params={{ workspace, entityTypeId: stats.entity_type_id }}
          search={{ categories: [categoryId] }}
        />
      }
    >
      {t('categories.openProducts', { count: stats.products })}
    </Button>
  );
};
