import { t } from '../i18n/i18n';
import { unmetPasswordRules } from '@hyllahq/api-types/passwordPolicy';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Form } from '@hyllahq/components/Form';
import { Input } from '@hyllahq/components/Input';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation, useNavigate } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { AuthCard } from './AuthCard';
import styles from './LoginScreen.module.css';
import { PasswordRules } from './PasswordRules';

export const ResetPasswordPage = () => {
  // In the fragment, which browsers do not send to the server
  const token = useLocation().hash;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [password, setPassword] = useState('');
  const [signOutOthers, setSignOutOthers] = useState(true);

  const link = useQuery({
    queryKey: ['passwordReset', token],
    queryFn: () => api.passwordReset.lookup({ token }),
    enabled: token !== '',
    gcTime: 0
  });
  const complete = useMutation({
    mutationFn: () =>
      api.passwordReset.complete({ token, password, sign_out_others: signOutOthers }),
    onSuccess: async () => {
      queryClient.clear();
      await navigate({ to: '/' });
    }
  });

  if (token === '' || link.data?.status === 'unavailable') {
    return (
      <AuthCard title={t('auth.linkNoLongerValid')}>
        <p className={styles.muted}>{t('auth.aResetLinkWorksFor')}</p>
        <Link className={styles.link} to="/forgot-password">
          {t('auth.sendANewLink')}
        </Link>
      </AuthCard>
    );
  }

  const email = link.data?.status === 'valid' ? link.data.email : undefined;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    complete.mutate();
  };

  return (
    <AuthCard title={t('auth.chooseANewPassword')}>
      {link.error && (
        <p className={styles.error} role="alert">
          {errorMessage(link.error)}
        </p>
      )}
      {email && (
        <>
          <p className={styles.muted}>{t('auth.for', { email })}</p>
          <Form onSubmit={submit}>
            <Field name="password">
              <FieldLabel>{t('common.newPassword')}</FieldLabel>
              <Input
                size="lg"
                type="password"
                autoComplete="new-password"
                required
                value={password}
                onChange={event => setPassword(event.target.value)}
              />
            </Field>
            <PasswordRules password={password} personal={[email]} />
            <Checkbox checked={signOutOthers} onCheckedChange={setSignOutOthers}>
              {t('auth.signOutOfAllOther')}
            </Checkbox>
            {complete.error && (
              <p className={styles.error} role="alert">
                {errorMessage(complete.error)}
              </p>
            )}
            <Button
              size="lg"
              type="submit"
              disabled={complete.isPending || unmetPasswordRules(password, [email]).length > 0}
            >
              {t('auth.saveAndSignIn')}
            </Button>
          </Form>
        </>
      )}
    </AuthCard>
  );
};
