import { Button } from '@hyllahq/components/Button';
import { Field, FieldError, FieldLabel } from '@hyllahq/components/Field';
import { Form } from '@hyllahq/components/Form';
import { Input } from '@hyllahq/components/Input';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import { version } from '../../package.json';
import { api } from '../lib/apiClient';
import { Brand } from '../routes/Brand';
import styles from './LoginScreen.module.css';
import { authConfigQuery } from './session';

const EyeIcon = ({ crossed }: { crossed: boolean }) => (
  <svg
    aria-hidden="true"
    width="15"
    height="15"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
    <circle cx="12" cy="12" r="3" />
    {crossed && <path d="m3 3 18 18" />}
  </svg>
);

const PasswordForm = ({ redirectTo }: { redirectTo: string }) => {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [showPassword, setShowPassword] = useState(false);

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
    <Form onSubmit={submit}>
      <Field name="username">
        <FieldLabel>Username or email</FieldLabel>
        <Input size="lg" autoComplete="username" required />
        <FieldError />
      </Field>
      <Field name="password">
        <FieldLabel>Password</FieldLabel>
        <div className={styles.password}>
          <Input
            size="lg"
            className={styles.passwordInput}
            type={showPassword ? 'text' : 'password'}
            autoComplete="current-password"
            required
          />
          <button
            type="button"
            className={styles.reveal}
            aria-label={showPassword ? 'Hide password' : 'Show password'}
            onClick={() => setShowPassword(shown => !shown)}
          >
            <EyeIcon crossed={showPassword} />
          </button>
        </div>
        <FieldError />
      </Field>
      {login.error && (
        <p className={styles.error} role="alert">
          {login.error.message}
        </p>
      )}
      <Button size="lg" type="submit" disabled={login.isPending}>
        Sign in
      </Button>
    </Form>
  );
};

export const LoginScreen = ({ redirectTo }: { redirectTo: string }) => {
  const config = useQuery(authConfigQuery);
  const status = config.error ? 'offline' : config.data ? 'online' : 'checking';

  return (
    <main className={styles.screen}>
      <div className={styles.card}>
        <header className={styles.header}>
          <Brand />
          <div>
            <h1 className={styles.title}>Sign in</h1>
            <div className={styles.server}>
              <span className={styles.status} data-status={status} aria-hidden="true" />
              {window.location.host}
            </div>
          </div>
        </header>
        {config.data?.kind === 'password' && <PasswordForm redirectTo={redirectTo} />}
        {config.error && (
          <p className={styles.error} role="alert">
            Could not reach the server
          </p>
        )}
      </div>
      <span className={styles.version}>v{version}</span>
    </main>
  );
};
