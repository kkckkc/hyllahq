import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import type { FormEvent } from 'react';
import { Button } from '../components/Button';
import { TextInput } from '../components/TextInput';
import { api } from '../lib/apiClient';
import styles from './LoginScreen.module.css';
import { authConfigQuery } from './session';

const PasswordForm = ({ redirectTo }: { redirectTo: string }) => {
  const router = useRouter();
  const queryClient = useQueryClient();

  const login = useMutation({
    mutationFn: (credentials: { username: string; password: string }) =>
      api.auth.login(credentials),
    onSuccess: () => {
      queryClient.clear();
      router.history.push(redirectTo);
    }
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    login.mutate({
      username: String(form.get('username')),
      password: String(form.get('password'))
    });
  };

  return (
    <form className={styles.form} onSubmit={submit}>
      <TextInput label="Username or email" name="username" autoComplete="username" required />
      <TextInput
        label="Password"
        name="password"
        type="password"
        autoComplete="current-password"
        required
      />
      {login.error && (
        <p className={styles.error} role="alert">
          {login.error.message}
        </p>
      )}
      <Button type="submit" disabled={login.isPending}>
        Sign in
      </Button>
    </form>
  );
};

export const LoginScreen = ({ redirectTo }: { redirectTo: string }) => {
  const config = useQuery(authConfigQuery);

  return (
    <main className={styles.screen}>
      <div className={styles.card}>
        <h1 className={styles.title}>HyllaHQ</h1>
        {config.data?.kind === 'password' && <PasswordForm redirectTo={redirectTo} />}
        {config.error && (
          <p className={styles.error} role="alert">
            Could not reach the server
          </p>
        )}
      </div>
    </main>
  );
};
