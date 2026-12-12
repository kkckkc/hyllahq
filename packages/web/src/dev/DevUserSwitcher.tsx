import {
  Menu,
  MenuContent,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
  Submenu,
  SubmenuTrigger
} from '@hyllahq/components/Menu';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { currentUserQuery } from '../auth/session';
import { api } from '../lib/apiClient';
import { devConfigQuery, devUsersQuery } from './devQueries';

/** Renders only when the server enables development user switching. */
export const DevUserSwitcher = ({
  standalone = false,
  triggerClassName
}: {
  standalone?: boolean;
  triggerClassName?: string;
}) => {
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

  const label = 'Switch user (dev)';
  const options = (
    <MenuRadioGroup value={current?.id ?? ''} onValueChange={value => switchTo(String(value))}>
      {(users ?? []).map(user => (
        <MenuRadioItem key={user.id} value={user.id} disabled={!user.is_active}>
          {user.display_name} ({user.username})
        </MenuRadioItem>
      ))}
    </MenuRadioGroup>
  );

  return standalone ? (
    <Menu>
      <MenuTrigger className={triggerClassName}>{label}</MenuTrigger>
      <MenuContent size="sm">{options}</MenuContent>
    </Menu>
  ) : (
    <Submenu>
      <SubmenuTrigger>{label}</SubmenuTrigger>
      <MenuContent size="sm" side="right">
        {options}
      </MenuContent>
    </Submenu>
  );
};
