import { Button } from '@hyllahq/components/Button';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Form } from '@hyllahq/components/Form';
import { Input } from '@hyllahq/components/Input';
import { useMutation } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { AuthCard } from './AuthCard';
import styles from './LoginScreen.module.css';

const BackToSignIn = () => (
  <Link className={styles.link} to="/login">
    Back to sign in
  </Link>
);

export const ForgotPasswordPage = () => {
  const [email, setEmail] = useState('');
  const request = useMutation({
    mutationFn: () => api.passwordReset.request({ email })
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    request.mutate();
  };

  if (request.isSuccess) {
    return (
      <AuthCard title="Check your email">
        <p className={styles.muted}>
          If {email} has an account here, a reset link is on its way. It works for 30 minutes and
          only once.
        </p>
        <p className={styles.muted}>Nothing after a few minutes? Check your spam folder.</p>
        <BackToSignIn />
      </AuthCard>
    );
  }

  return (
    <AuthCard title="Reset your password">
      <p className={styles.muted}>We'll email you a link that works for 30 minutes.</p>
      <Form onSubmit={submit}>
        <Field name="email">
          <FieldLabel>Email</FieldLabel>
          <Input
            size="lg"
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={event => setEmail(event.target.value)}
          />
        </Field>
        {request.error && (
          <p className={styles.error} role="alert">
            {errorMessage(request.error)}
          </p>
        )}
        <Button size="lg" type="submit" disabled={request.isPending}>
          Send reset link
        </Button>
      </Form>
      <BackToSignIn />
    </AuthCard>
  );
};
