import { useParams } from '@tanstack/react-router';

/** The id of the workspace in the URL (its first segment), for pages inside a workspace. */
export const useWorkspaceId = (): string => {
  const { workspace } = useParams({ strict: false });
  if (workspace === undefined) throw new Error('Not on a page inside a workspace');
  return workspace;
};
