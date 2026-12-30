import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { SuggestInput } from './SuggestInput';

const meta: Meta = { title: 'Components/SuggestInput' };
export default meta;

const Example = () => {
  const [value, setValue] = useState('id');
  return (
    <div style={{ width: 280 }}>
      <SuggestInput
        aria-label="Column"
        suggestions={[{ value: 'id' }, { value: 'title', label: 'Title' }, { value: 'price' }]}
        value={value}
        onValueChange={setValue}
      />
    </div>
  );
};

export const Default: StoryObj = { render: () => <Example /> };
