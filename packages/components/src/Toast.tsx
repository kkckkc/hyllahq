import { Toast as BaseToast } from '@base-ui/react/toast';
import type { ReactNode } from 'react';
import { CloseIcon } from './icons';
import { useLabels } from './LabelsProvider';
import styles from './Toast.module.css';

/**
 * `add({ title, description, type, actionProps })`, where `type` is a tone: primary, neutral or
 * danger, and `actionProps` (`{ children, onClick }`) adds a button such as Undo.
 */
export const useToast = BaseToast.useToastManager;

const ToastList = () => {
  const { toasts } = useToast();
  const labels = useLabels();
  return toasts.map(toast => (
    <BaseToast.Root
      key={toast.id}
      toast={toast}
      className={styles.toast}
      data-tone={toast.type ?? 'neutral'}
    >
      <BaseToast.Title className={styles.title} />
      <BaseToast.Description className={styles.description} />
      <BaseToast.Action className={styles.action} />
      <BaseToast.Close className={styles.close} aria-label={labels.dismiss}>
        <CloseIcon />
      </BaseToast.Close>
    </BaseToast.Root>
  ));
};

const ToastViewport = () => {
  const labels = useLabels();
  return (
    <BaseToast.Viewport className={styles.viewport} aria-label={labels.notifications}>
      <ToastList />
    </BaseToast.Viewport>
  );
};

export const ToastProvider = ({ children }: { children: ReactNode }) => (
  <BaseToast.Provider>
    {children}
    <BaseToast.Portal>
      <ToastViewport />
    </BaseToast.Portal>
  </BaseToast.Provider>
);
