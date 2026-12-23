import type { Meta, StoryObj } from '@storybook/react-vite';
import { Textarea } from './Textarea';

const meta: Meta = { title: 'Components/Textarea' };
export default meta;

export const Default: StoryObj = {
  render: () => (
    <div style={{ display: 'grid', gap: 8, width: 320 }}>
      <Textarea aria-label="Default" placeholder="Write something" />
      <Textarea aria-label="Disabled" placeholder="Disabled" disabled />
    </div>
  )
};
