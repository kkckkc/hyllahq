import { useQuery } from '@tanstack/react-query';
import { currentUserQuery } from '../auth/session';
import { useAccess } from '../auth/workspaceAccess';
import type { NavContext } from './pages';

/** Who is looking at the menus, for `visiblePages`. */
export const useNavContext = (): NavContext => {
  const access = useAccess();
  const user = useQuery(currentUserQuery).data ?? undefined;
  return { access, user };
};
