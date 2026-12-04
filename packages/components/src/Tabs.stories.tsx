import type { Meta, StoryObj } from '@storybook/react-vite';
import { Tab, Tabs, TabsList, TabsPanel } from './Tabs';

const meta: Meta = { title: 'Components/Tabs' };
export default meta;

export const Default: StoryObj = {
  render: () => (
    <div style={{ display: 'grid', gap: 24 }}>
      {(['underline', 'pill'] as const).map(variant => (
        <Tabs key={variant} variant={variant} defaultValue="general">
          <TabsList>
            <Tab value="general">General</Tab>
            <Tab value="media">Media</Tab>
            <Tab value="history" disabled>
              History
            </Tab>
          </TabsList>
          <TabsPanel value="general">General settings</TabsPanel>
          <TabsPanel value="media">Images and documents</TabsPanel>
        </Tabs>
      ))}
    </div>
  )
};
