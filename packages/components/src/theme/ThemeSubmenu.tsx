import { useSyncExternalStore } from 'react';
import { useLabels } from '../LabelsProvider';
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

  const labels = useLabels();

  return (
    <Submenu>
      <SubmenuTrigger>{labels.theme}</SubmenuTrigger>
      <MenuContent size="sm" side="right">
        <MenuRadioGroup
          value={preference}
          onValueChange={value => setThemePreference(parsePreference(value))}
        >
          <MenuRadioItem value="light">{labels.lightTheme}</MenuRadioItem>
          <MenuRadioItem value="dark">{labels.darkTheme}</MenuRadioItem>
          <MenuRadioItem value="system">{labels.systemTheme}</MenuRadioItem>
        </MenuRadioGroup>
      </MenuContent>
    </Submenu>
  );
};
