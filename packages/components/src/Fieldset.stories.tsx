import type { Meta, StoryObj } from '@storybook/react-vite';
import { Checkbox } from './Checkbox';
import { Fieldset, FieldsetLegend } from './Fieldset';

const meta: Meta = { title: 'Components/Fieldset' };
export default meta;

export const Default: StoryObj = {
  render: () => (
    <Fieldset variant="boxed">
      <FieldsetLegend>Channels</FieldsetLegend>
      <Checkbox defaultChecked>Web shop</Checkbox>
      <Checkbox>Print catalogue</Checkbox>
    </Fieldset>
  )
};
