import { Button } from '@hyllahq/components/Button';
import { Field, FieldError, FieldLabel } from '@hyllahq/components/Field';
import { Form } from '@hyllahq/components/Form';
import { Input } from '@hyllahq/components/Input';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useRouter } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import { api } from '../lib/apiClient';
import { AuthCard } from './AuthCard';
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

export const PasswordForm = ({
  onSignedIn,
  username
}: {
  onSignedIn: () => unknown;
  /** Filled in when known */
  username?: string;
}) => {
  const [showPassword, setShowPassword] = useState(false);

  const login = useMutation({
    mutationFn: (credentials: { username: string; password: string }) =>
      api.auth.login(credentials),
    onSuccess: onSignedIn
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
        <Input size="lg" autoComplete="username" defaultValue={username} required />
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

/** Why the identity provider's sign-in did not end in a session, by the `error` in the URL. */
const signInErrors: Record<string, string> = {
  inactive: 'User account is inactive',
  account_exists:
    'There is already an account with this email address. Ask an administrator for help.'
};

export const LoginScreen = ({ redirectTo, error }: { redirectTo: string; error?: string }) => {
  const router = useRouter();
  const queryClient = useQueryClient();
  const config = useQuery(authConfigQuery);
  const signedIn = () => {
    queryClient.clear();
    router.history.push(redirectTo);
  };
  const status = config.error ? 'offline' : config.data ? 'online' : 'checking';

  return (
    <AuthCard title="Sign in" status={status}>
      {error && (
        <p className={styles.error} role="alert">
          {signInErrors[error] ?? 'Could not sign in. Try again.'}
        </p>
      )}
      {config.data?.kind === 'password' && <PasswordForm onSignedIn={signedIn} />}
      {config.data?.kind === 'redirect' && (
        <Button
          size="lg"
          onClick={() =>
            window.location.assign(
              `/api/auth/oidc/login?redirect=${encodeURIComponent(redirectTo)}`
            )
          }
        >
          Sign in with {config.data.provider_name ?? 'SSO'}
        </Button>
      )}
      {config.data?.email_enabled && (
        <Link className={styles.link} to="/forgot-password">
          Forgot password?
        </Link>
      )}
      {config.error && (
        <p className={styles.error} role="alert">
          Could not reach the server
        </p>
      )}
    </AuthCard>
  );
};
