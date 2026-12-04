import type { Meta, StoryObj } from '@storybook/react-vite';
import { Button } from './Button';
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
  Submenu,
  SubmenuTrigger
} from './Menu';

const meta: Meta = { title: 'Components/Menu' };
export default meta;

export const Default: StoryObj = {
  render: () => (
    <Menu>
      <MenuTrigger render={<Button variant="outline" />}>Actions</MenuTrigger>
      <MenuContent>
        <MenuItem>Duplicate</MenuItem>
        <MenuItem disabled>Archive</MenuItem>
        <MenuCheckboxItem defaultChecked>Show variants</MenuCheckboxItem>
        <MenuSeparator />
        <Submenu>
          <SubmenuTrigger>Export</SubmenuTrigger>
          <MenuContent side="right">
            <MenuItem>CSV</MenuItem>
            <MenuItem>JSON</MenuItem>
          </MenuContent>
        </Submenu>
      </MenuContent>
    </Menu>
  )
};
