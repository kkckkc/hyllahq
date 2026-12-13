import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { Button } from './Button';
import { CommandPalette } from './CommandPalette';

const meta: Meta = { title: 'Components/CommandPalette' };
export default meta;

const Demo = () => {
  const [open, setOpen] = useState(true);
  const [query, setQuery] = useState('');
  const onSelect = () => {};
  const groups = [
    {
      title: 'Products',
      items: [
        {
          id: 'jacket',
          label: 'Shell jacket',
          description: 'Product · SKU: NV-JK-1042',
          mark: 'P',
          onSelect
        }
      ]
    },
    {
      title: 'Actions',
      items: [{ id: 'new', label: 'New product', mark: '>', tone: 'action' as const, onSelect }]
    }
  ].map(group => ({
    ...group,
    items: group.items.filter(item => item.label.toLowerCase().includes(query.toLowerCase()))
  }));
  return (
    <>
      <Button onClick={() => setOpen(true)}>Open palette</Button>
      <CommandPalette
        open={open}
        onOpenChange={setOpen}
        query={query}
        onQueryChange={setQuery}
        groups={groups.filter(group => group.items.length > 0)}
        placeholder="Search…"
      />
    </>
  );
};

export const Default: StoryObj = { render: () => <Demo /> };
