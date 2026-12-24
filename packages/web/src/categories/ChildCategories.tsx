import type { Category } from '@hyllahq/api-types/categoriesContract';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useCan } from '../auth/workspaceAccess';
import { format, t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { categoryCountsQuery } from './categoryQueries';
import { countsByCategory } from './categoryTreeDraft';
import styles from './CategoryProducts.module.css';

/** The categories directly below a category, with their codes and how many records they hold. */
export const ChildCategories = ({
  treeCode,
  categories
}: {
  treeCode: string;
  categories: Category[];
}) => {
  const workspace = useWorkspaceId();
  const canView = useCan('data.view');
  // The same counts as the sidebar's, so that they are already read
  const counts = useQuery({ ...categoryCountsQuery(workspace, treeCode), enabled: canView });
  const totals = countsByCategory(counts.data?.categories ?? []);

  if (categories.length === 0) return null;

  return (
    <section className={styles.section} aria-labelledby="child-categories">
      <div className={styles.header}>
        <h2 id="child-categories" className={styles.title}>
          {t('categories.childCategories')}
        </h2>
      </div>
      <Table aria-labelledby="child-categories">
        <TableHeader>
          <TableRow>
            <TableHead>{t('common.name')}</TableHead>
            <TableHead>{t('common.code')}</TableHead>
            {counts.data && <TableHead align="end">{t('common.products')}</TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {categories.map(child => (
            <TableRow key={child.id}>
              <TableCell>
                <Link
                  to="/$workspace/category-trees/$treeCode/$categoryId"
                  params={{ workspace, treeCode, categoryId: child.id }}
                  className={styles.record}
                >
                  {child.label}
                </Link>
              </TableCell>
              <TableCell>
                <span className={styles.mono}>{child.code}</span>
              </TableCell>
              {counts.data && (
                <TableCell align="end">{format().number(totals.get(child.id) ?? 0)}</TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
};
