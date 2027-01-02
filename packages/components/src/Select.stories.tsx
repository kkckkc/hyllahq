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

export const Nested: StoryObj = {
  render: () => (
    <Select>
      <SelectTrigger aria-label="Parent" placeholder="Pick a parent" />
      <SelectContent>
        <SelectItem value="furniture">Furniture</SelectItem>
        <SelectItem value="chairs" nested>
          Chairs
        </SelectItem>
        <SelectItem value="office" nested={2}>
          Office chairs
        </SelectItem>
      </SelectContent>
    </Select>
  )
};
