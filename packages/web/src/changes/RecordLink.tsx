import type { ChangeRequest } from '@hyllahq/api-types/changeRequestsContract';
import { Link } from '@tanstack/react-router';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/** The record a request is about. */
export const RecordLink = ({ entity }: Pick<ChangeRequest, 'entity'>) => {
  const workspace = useWorkspaceId();
  return (
    <Link
      to="/$workspace/catalog/$entityTypeId/$entityId"
      params={{ workspace, entityTypeId: entity.entity_type_id, entityId: entity.id }}
    >
      {entity.title}
    </Link>
  );
};
