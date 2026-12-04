import { useSyncExternalStore } from 'react';
import { MenuContent, MenuRadioGroup, MenuRadioItem, Submenu, SubmenuTrigger } from '../Menu';
import {
  getThemePreference,
  parsePreference,
  setThemePreference,
  subscribeThemePreference
} from './theme';

/** A "Theme" entry to place inside a `MenuContent`. */
export const ThemeSubmenu = () => {
  const preference = useSyncExternalStore(subscribeThemePreference, getThemePreference);

  return (
    <Submenu>
      <SubmenuTrigger>Theme</SubmenuTrigger>
      <MenuContent size="sm" side="right">
        <MenuRadioGroup
          value={preference}
          onValueChange={value => setThemePreference(parsePreference(value))}
        >
          <MenuRadioItem value="light">Light</MenuRadioItem>
          <MenuRadioItem value="dark">Dark</MenuRadioItem>
          <MenuRadioItem value="system">System</MenuRadioItem>
        </MenuRadioGroup>
      </MenuContent>
    </Submenu>
  );
};
