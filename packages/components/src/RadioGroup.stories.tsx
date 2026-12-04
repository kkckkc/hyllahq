import type { Meta, StoryObj } from '@storybook/react-vite';
import { Radio, RadioGroup } from './RadioGroup';

const meta: Meta = { title: 'Components/RadioGroup' };
export default meta;

export const Default: StoryObj = {
  render: () => (
    <RadioGroup defaultValue="draft" aria-label="Status">
      <Radio value="draft">Draft</Radio>
      <Radio value="published">Published</Radio>
      <Radio value="archived" disabled>
        Archived
      </Radio>
    </RadioGroup>
  )
};
