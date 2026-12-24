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
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { pathText } from './categoryPath';
import { categoryTreesQuery, incomingMappingsQuery } from './categoryQueries';
import styles from './CategoryProducts.module.css';

/** The categories that are mapped to a category, such as those of the master taxonomy. */
export const MappedFrom = ({ categoryId }: { categoryId: string }) => {
  const workspace = useWorkspaceId();
  const sources = useQuery(incomingMappingsQuery(workspace, categoryId)).data ?? [];
  const trees = useQuery(categoryTreesQuery(workspace)).data ?? [];
  if (sources.length === 0) return null;

  return (
    <section className={styles.section} aria-labelledby="mapped-from">
      <div className={styles.header}>
        <h2 id="mapped-from" className={styles.title}>
          {t('categories.mappedFrom')}
        </h2>
      </div>
      <Table aria-labelledby="mapped-from">
        <TableHeader>
          <TableRow>
            <TableHead>{t('common.name')}</TableHead>
            <TableHead>{t('common.categoryTree')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {sources.map(source => (
            <TableRow key={source.id}>
              <TableCell>
                <Link
                  to="/$workspace/category-trees/$treeCode/$categoryId"
                  params={{ workspace, treeCode: source.tree_code, categoryId: source.id }}
                  className={styles.record}
                >
                  {pathText(source.path)}
                </Link>
              </TableCell>
              <TableCell>
                {trees.find(tree => tree.code === source.tree_code)?.label ?? source.tree_code}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
};
