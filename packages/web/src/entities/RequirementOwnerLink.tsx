import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import type { RequirementOwner } from './channelRequirements';

/** Opens the entity type or family where a requirement is set. */
export const RequirementOwnerLink = ({
  owner: { entityTypeId, familyId },
  className,
  children
}: {
  owner: RequirementOwner;
  className?: string | undefined;
  children: ReactNode;
}) => {
  const workspace = useWorkspaceId();
  return familyId === null ? (
    <Link
      to="/$workspace/entity-types/$entityTypeId"
      params={{ workspace, entityTypeId }}
      className={className}
    >
      {children}
    </Link>
  ) : (
    <Link
      to="/$workspace/entity-types/$entityTypeId/families/$familyId"
      params={{ workspace, entityTypeId, familyId }}
      className={className}
    >
      {children}
    </Link>
  );
};
