import { Tooltip as BaseTooltip } from '@base-ui/react/tooltip';
import type { ComponentProps, ReactElement, ReactNode } from 'react';
import styles from './Tooltip.module.css';

export const TooltipProvider = BaseTooltip.Provider;

/** Wraps a single element, which becomes the trigger. The trigger still needs its own label. */
export const Tooltip = ({
  content,
  children,
  variant = 'inverted',
  side = 'top'
}: {
  content: ReactNode;
  children: ReactElement;
  variant?: 'inverted' | 'surface';
  side?: ComponentProps<typeof BaseTooltip.Positioner>['side'];
}) => (
  <BaseTooltip.Root>
    <BaseTooltip.Trigger render={children} />
    <BaseTooltip.Portal>
      <BaseTooltip.Positioner className={styles.positioner} side={side} sideOffset={6}>
        <BaseTooltip.Popup className={styles.popup} data-variant={variant}>
          {content}
        </BaseTooltip.Popup>
      </BaseTooltip.Positioner>
    </BaseTooltip.Portal>
  </BaseTooltip.Root>
);
