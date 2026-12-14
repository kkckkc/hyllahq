import { t } from '../i18n/i18n';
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
    {t('auth.backToSignIn')}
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
      <AuthCard title={t('auth.checkYourEmail')}>
        <p className={styles.muted}>{t('auth.ifHasAnAccountHere', { email })}</p>
        <p className={styles.muted}>{t('auth.nothingAfterAFewMinutes')}</p>
        <BackToSignIn />
      </AuthCard>
    );
  }

  return (
    <AuthCard title={t('auth.resetYourPassword')}>
      <p className={styles.muted}>{t('auth.wellEmailYouALink')}</p>
      <Form onSubmit={submit}>
        <Field name="email">
          <FieldLabel>{t('common.email')}</FieldLabel>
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
          {t('auth.sendResetLink')}
        </Button>
      </Form>
      <BackToSignIn />
    </AuthCard>
  );
};
