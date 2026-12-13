import type { Entity, MergedFrom } from '@hyllahq/api-types/entitiesContract';
import { Button } from '@hyllahq/components/Button';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { entityTreeQuery } from './entityDetailQueries';
import styles from './MergedRecord.module.css';

const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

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
      <h1 className={styles.title}>This record isn’t here any more</h1>
      <p className={styles.text}>
        {merged.label} was merged into {survivor}
        {merged.merged_by_name === null ? '' : ` by ${merged.merged_by_name}`} on{' '}
        <time dateTime={merged.merged_at}>{day.format(new Date(merged.merged_at))}</time>. Its
        variants, history and links moved with it.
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
        Go to {survivor}
      </Button>
      <p className={styles.text}>
        Not what you were after?{' '}
        <Link to="/$workspace/catalog/$entityTypeId" params={{ workspace, entityTypeId }}>
          Search the list
        </Link>
      </p>
    </div>
  );
};
