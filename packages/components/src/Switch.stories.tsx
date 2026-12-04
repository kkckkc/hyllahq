import type { Meta, StoryObj } from '@storybook/react-vite';
import { Switch } from './Switch';

const meta: Meta = { title: 'Components/Switch' };
export default meta;

export const Default: StoryObj = {
  render: () => (
    <div style={{ display: 'grid', gap: 8, width: 160 }}>
      <Switch defaultChecked>Visible</Switch>
      <Switch>Featured</Switch>
      <Switch disabled>Disabled</Switch>
    </div>
  )
};
