import type { Meta, StoryObj } from '@storybook/react-vite';
import { NumberField } from './NumberField';

const meta: Meta = { title: 'Components/NumberField' };
export default meta;

export const Default: StoryObj = {
  render: () => <NumberField label="Stock" defaultValue={10} min={0} />
};
