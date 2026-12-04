import type { Meta, StoryObj } from '@storybook/react-vite';
import { Button } from './Button';
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger
} from './Popover';

const meta: Meta = { title: 'Components/Popover' };
export default meta;

export const Default: StoryObj = {
  render: () => (
    <Popover>
      <PopoverTrigger render={<Button variant="outline" />}>Details</PopoverTrigger>
      <PopoverContent>
        <PopoverTitle>Details</PopoverTitle>
        <PopoverDescription>Last updated today.</PopoverDescription>
      </PopoverContent>
    </Popover>
  )
};
