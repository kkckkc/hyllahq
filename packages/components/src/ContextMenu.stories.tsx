import type { Meta, StoryObj } from '@storybook/react-vite';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from './ContextMenu';
import { TrashIcon } from './icons';

const meta: Meta = { title: 'Components/ContextMenu' };
export default meta;

export const Default: StoryObj = {
  render: () => (
    <ContextMenu>
      <ContextMenuTrigger render={<div style={{ padding: 32, border: '1px dashed gray' }} />}>
        Right-click here
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem>Edit</ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem tone="danger" icon={<TrashIcon />}>
          Remove
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
};
