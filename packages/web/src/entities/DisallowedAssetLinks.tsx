import type { AssetRole } from '@hyllahq/api-types/assetLinksContract';
import { Button } from '@hyllahq/components/Button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './EntityTypesPage.module.css';
import { DISALLOWED_LINKS_PAGE, disallowedLinksQuery } from './entityTypeQueries';

/**
 * The asset links that the type stopped accepting after they were made, each leading to the record
 * where it can be moved to another role or unlinked. Nothing is shown when there are none.
 */
export const DisallowedAssetLinks = ({
  entityTypeId,
  roles
}: {
  entityTypeId: string;
  roles: readonly AssetRole[];
}) => {
  const workspace = useWorkspaceId();
  const [offset, setOffset] = useState(0);
  const links = useQuery({
    ...disallowedLinksQuery(workspace, entityTypeId, offset),
    placeholderData: keepPreviousData
  });
  if (links.error) {
    return (
      <p className={dialogStyles.error} role="alert">
        {errorMessage(links.error)}
      </p>
    );
  }
  if (!links.data || links.data.total === 0) return null;
  const { items, total, restricted } = links.data;

  return (
    <section aria-label={t('entities.linksToReview')} className={styles.section}>
      <h2 className={styles.sectionTitle}>
        {t('entities.linksToReview')} ({total})
      </h2>
      <p className={styles.muted}>{t('entities.linksToReviewHint')}</p>
      {items.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('common.record')}</TableHead>
              <TableHead>{t('entities.linkedAsset')}</TableHead>
              <TableHead>{t('common.role')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map(item => (
              <TableRow key={item.link_id}>
                <TableCell>
                  <Link
                    to="/$workspace/catalog/$entityTypeId/$entityId"
                    params={{
                      workspace,
                      entityTypeId: item.entity_type_id,
                      entityId: item.entity_id
                    }}
                    search={{ tab: 'assets' }}
                  >
                    {item.title}
                  </Link>
                </TableCell>
                <TableCell>{item.asset_name}</TableCell>
                <TableCell>
                  {roles.find(role => role.code === item.role)?.label ?? item.role}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {restricted > 0 && (
        <p className={styles.muted}>{t('entities.linksOutOfReach', { count: restricted })}</p>
      )}
      {(offset > 0 || total > offset + DISALLOWED_LINKS_PAGE) && (
        <div className={styles.pager}>
          <Button
            size="sm"
            variant="outline"
            tone="neutral"
            disabled={offset === 0}
            onClick={() => setOffset(Math.max(0, offset - DISALLOWED_LINKS_PAGE))}
          >
            {t('common.previous')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            tone="neutral"
            disabled={total <= offset + DISALLOWED_LINKS_PAGE}
            onClick={() => setOffset(offset + DISALLOWED_LINKS_PAGE)}
          >
            {t('common.next')}
          </Button>
        </div>
      )}
    </section>
  );
};
