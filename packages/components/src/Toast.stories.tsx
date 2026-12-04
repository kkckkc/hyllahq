import type { Meta, StoryObj } from '@storybook/react-vite';
import { Button } from './Button';
import { ToastProvider, useToast } from './Toast';

const Triggers = () => {
  const toast = useToast();
  return (
    <div style={{ display: 'flex', gap: 8 }}>
      {(['primary', 'neutral', 'danger'] as const).map(tone => (
        <Button
          key={tone}
          tone={tone}
          onClick={() => toast.add({ title: 'Product saved', description: tone, type: tone })}
        >
          {tone}
        </Button>
      ))}
    </div>
  );
};

const meta: Meta = { title: 'Components/Toast' };
export default meta;

export const Default: StoryObj = {
  render: () => (
    <ToastProvider>
      <Triggers />
    </ToastProvider>
  )
};
