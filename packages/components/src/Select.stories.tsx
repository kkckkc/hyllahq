import type { Meta, StoryObj } from '@storybook/react-vite';
import { Select, SelectContent, SelectItem, SelectTrigger } from './Select';

const meta: Meta = { title: 'Components/Select' };
export default meta;

export const Default: StoryObj = {
  render: () => (
    <Select>
      <SelectTrigger aria-label="Category" placeholder="Pick a category" />
      <SelectContent>
        <SelectItem value="Chairs">Chairs</SelectItem>
        <SelectItem value="Tables">Tables</SelectItem>
        <SelectItem value="Shelves">Shelves</SelectItem>
      </SelectContent>
    </Select>
  )
};
