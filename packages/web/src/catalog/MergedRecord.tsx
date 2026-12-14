import { rich } from '../i18n/rich';
import { format, t } from '../i18n/i18n';
import type { Entity, MergedFrom } from '@hyllahq/api-types/entitiesContract';
import { Button } from '@hyllahq/components/Button';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { entityTreeQuery } from './entityDetailQueries';
import styles from './MergedRecord.module.css';

/** What the address of a merged record shows: where it went, and the way there. */
export const MergedRecord = ({
  entityTypeId,
  survivorId,
  merged
}: {
  entityTypeId: Entity['entity_type_id'];
  survivorId: string;
  merged: MergedFrom;
}) => {
  const workspace = useWorkspaceId();
  const tree = useQuery(entityTreeQuery(workspace, survivorId));
  // A merged variant leads to a variant, a merged record to a root
  const survivor = tree.data?.items.find(item => item.id === survivorId)?.title ?? survivorId;
  return (
    <div className={styles.page}>
      <h1 className={styles.title}>{t('catalog.thisRecordIsntHereAny')}</h1>
      <p className={styles.text}>
        {rich(
          merged.merged_by_name === null
            ? t('catalog.wasMergedInto', { record: merged.label, survivor })
            : t('catalog.wasMergedIntoBy', {
                record: merged.label,
                survivor,
                user: merged.merged_by_name
              }),
          { date: <time dateTime={merged.merged_at}>{format().date(merged.merged_at)}</time> }
        )}
      </p>
      <Button
        nativeButton={false}
        render={
          <Link
            to="/$workspace/catalog/$entityTypeId/$entityId"
            params={{ workspace, entityTypeId, entityId: survivorId }}
          />
        }
      >
        {t('catalog.goTo', { survivor })}
      </Button>
      <p className={styles.text}>
        {t('catalog.notWhatYouWereAfter')}{' '}
        <Link to="/$workspace/catalog/$entityTypeId" params={{ workspace, entityTypeId }}>
          {t('catalog.searchTheList')}
        </Link>
      </p>
    </div>
  );
};
