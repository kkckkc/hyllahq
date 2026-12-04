import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Outlet, useNavigate } from '@tanstack/react-router';
import { currentUserQuery } from '../auth/session';
import { Button } from '../components/Button';
import { api } from '../lib/apiClient';
import styles from './AppShell.module.css';

export const AppShell = () => {
  const { data: user } = useQuery(currentUserQuery);
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const signOut = async () => {
    await api.auth.logout();
    queryClient.clear();
    await navigate({ to: '/login' });
  };

  return (
    <>
      <header className={styles.header}>
        <strong>HyllaHQ</strong>
        <span className={styles.user}>{user?.display_name}</span>
        <Button onClick={signOut}>Sign out</Button>
      </header>
      <main className={styles.content}>
        <Outlet />
      </main>
    </>
  );
};
