import { Toast as BaseToast } from '@base-ui/react/toast';
import type { ReactNode } from 'react';
import { CloseIcon } from './icons';
import styles from './Toast.module.css';

/** `add({ title, description, type })`, where `type` is a tone: primary, neutral or danger. */
export const useToast = BaseToast.useToastManager;

const ToastList = () => {
  const { toasts } = useToast();
  return toasts.map(toast => (
    <BaseToast.Root
      key={toast.id}
      toast={toast}
      className={styles.toast}
      data-tone={toast.type ?? 'neutral'}
    >
      <BaseToast.Title className={styles.title} />
      <BaseToast.Description className={styles.description} />
      <BaseToast.Close className={styles.close} aria-label="Dismiss">
        <CloseIcon />
      </BaseToast.Close>
    </BaseToast.Root>
  ));
};

export const ToastProvider = ({ children }: { children: ReactNode }) => (
  <BaseToast.Provider>
    {children}
    <BaseToast.Portal>
      <BaseToast.Viewport className={styles.viewport}>
        <ToastList />
      </BaseToast.Viewport>
    </BaseToast.Portal>
  </BaseToast.Provider>
);
