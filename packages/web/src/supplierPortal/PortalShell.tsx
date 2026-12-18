import { t } from '../i18n/i18n';
import { Button } from '@hyllahq/components/Button';
import { useQuery } from '@tanstack/react-query';
import { Outlet } from '@tanstack/react-router';
import { currentUserQuery } from '../auth/session';
import { useSignOut } from '../auth/useSignOut';
import styles from './Portal.module.css';

/** The frame of the supplier portal: no workspace navigation, only who is signed in. */
export const PortalShell = () => {
  const user = useQuery(currentUserQuery).data;
  const signOut = useSignOut();
  return (
    <div className={styles.shell}>
      <header className={styles.bar}>
        <span className={styles.brand}>{user?.display_name}</span>
        <Button variant="ghost" tone="neutral" size="sm" onClick={() => void signOut()}>
          {t('common.signOut')}
        </Button>
      </header>
      <main className={styles.main}>
        <Outlet />
      </main>
    </div>
  );
};
