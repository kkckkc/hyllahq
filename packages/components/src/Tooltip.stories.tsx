import type { Meta, StoryObj } from '@storybook/react-vite';
import { Button } from './Button';
import { Tooltip, TooltipProvider } from './Tooltip';

const meta: Meta = { title: 'Components/Tooltip' };
export default meta;

export const Default: StoryObj = {
  render: () => (
    <TooltipProvider>
      <div style={{ display: 'flex', gap: 8, padding: 48 }}>
        <Tooltip content="Inverted">
          <Button>Inverted</Button>
        </Tooltip>
        <Tooltip content="Surface" variant="surface">
          <Button variant="outline">Surface</Button>
        </Tooltip>
      </div>
    </TooltipProvider>
  )
};
