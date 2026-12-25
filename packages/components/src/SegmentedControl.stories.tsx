import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { SegmentedControl } from './SegmentedControl';

const meta: Meta = { title: 'Components/SegmentedControl' };
export default meta;

export const Default: StoryObj = {
  render: () => {
    const [value, setValue] = useState('all');
    return (
      <SegmentedControl
        label="Kind"
        value={value}
        onValueChange={setValue}
        options={[
          { value: 'all', label: 'All' },
          { value: 'image', label: 'Images' },
          { value: 'video', label: 'Video' }
        ]}
      />
    );
  }
};
