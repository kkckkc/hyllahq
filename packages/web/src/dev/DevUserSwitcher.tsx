import {
  Menu,
  MenuContent,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
  Submenu,
  SubmenuTrigger
} from '@hyllahq/components/Menu';
import { useToast } from '@hyllahq/components/Toast';
import { useMutation, useQuery } from '@tanstack/react-query';
import { currentUserQuery } from '../auth/session';
import { api } from '../lib/apiClient';
import { devConfigQuery, devUsersQuery } from './devQueries';
import { notifyDevUserSwitch } from './devUserSwitchEvents';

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
  const toasts = useToast();
  const switchUser = useMutation({
    mutationFn: (userId: string) => api.dev.switchUser({ userId }),
    onSuccess: notifyDevUserSwitch,
    onError: error => {
      toasts.add({ title: 'Could not switch user', description: error.message });
    }
  });

  if (!enabled) return null;

  const switchTo = (userId: string) => {
    if (userId === current?.id || switchUser.isPending) return;
    switchUser.mutate(userId);
  };

  const label = 'Switch user (dev)';
  const options = (
    <MenuRadioGroup value={current?.id ?? ''} onValueChange={value => switchTo(String(value))}>
      {(users ?? []).map(user => (
        <MenuRadioItem
          key={user.id}
          value={user.id}
          disabled={!user.is_active || switchUser.isPending}
        >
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
