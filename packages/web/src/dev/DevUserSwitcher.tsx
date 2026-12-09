import {
  MenuContent,
  MenuRadioGroup,
  MenuRadioItem,
  Submenu,
  SubmenuTrigger
} from '@hyllahq/components/Menu';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { currentUserQuery } from '../auth/session';
import { api } from '../lib/apiClient';
import { devConfigQuery, devUsersQuery } from './devQueries';

/** A "Switch user" entry for the user menu. Renders only when the server enables the switcher. */
export const DevUserSwitcher = () => {
  const { data: config } = useQuery(devConfigQuery);
  const enabled = config?.userSwitcherEnabled ?? false;
  const { data: users } = useQuery({ ...devUsersQuery, enabled });
  const { data: current } = useQuery(currentUserQuery);
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  if (!enabled) return null;

  const switchTo = async (userId: string) => {
    if (userId === current?.id) return;
    await api.dev.switchUser({ userId });
    queryClient.clear();
    await navigate({ to: '/' });
  };

  return (
    <Submenu>
      <SubmenuTrigger>Switch user (dev)</SubmenuTrigger>
      <MenuContent size="sm" side="right">
        <MenuRadioGroup value={current?.id ?? ''} onValueChange={value => switchTo(String(value))}>
          {(users ?? []).map(user => (
            <MenuRadioItem key={user.id} value={user.id} disabled={!user.is_active}>
              {user.display_name} ({user.username})
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuContent>
    </Submenu>
  );
};
