import type { Meta, StoryObj } from '@storybook/react-vite';
import {
  Combobox,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem
} from './Combobox';

const materials = ['Oak', 'Birch', 'Steel', 'Glass'];

const items = (
  <ComboboxContent>
    {(item: string) => (
      <ComboboxItem key={item} value={item}>
        {item}
      </ComboboxItem>
    )}
  </ComboboxContent>
);

const meta: Meta = { title: 'Components/Combobox' };
export default meta;

export const Default: StoryObj = {
  render: () => (
    <div style={{ display: 'grid', gap: 16, width: 280 }}>
      <Combobox items={materials}>
        <ComboboxInput aria-label="Material" placeholder="Material" />
        {items}
      </Combobox>
      <Combobox items={materials} multiple defaultValue={['Oak']}>
        <ComboboxChipsInput aria-label="Materials" />
        {items}
      </Combobox>
    </div>
  )
};
