import type { Meta, StoryObj } from '@storybook/react-vite';
import { Input } from './Input';

const meta: Meta = { title: 'Components/Input' };
export default meta;

export const Default: StoryObj = {
  render: () => (
    <div style={{ display: 'grid', gap: 8, width: 240 }}>
      <Input aria-label="Outline" placeholder="Outline" />
      <Input aria-label="Filled" placeholder="Filled" variant="filled" />
      <Input aria-label="Disabled" placeholder="Disabled" disabled />
    </div>
  )
};
