import { roleLabelOfName } from '../i18n/labels';
import { format, t } from '../i18n/i18n';
import type { InviteDetails } from '@hyllahq/api-types/authContract';
import { unmetPasswordRules } from '@hyllahq/api-types/passwordPolicy';
import { Button } from '@hyllahq/components/Button';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Form } from '@hyllahq/components/Form';
import { Input } from '@hyllahq/components/Input';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation, useNavigate } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { AuthCard } from './AuthCard';
import { PasswordForm } from './LoginScreen';
import styles from './LoginScreen.module.css';
import { PasswordRules } from './PasswordRules';
import { currentUserQuery } from './session';
import { useSignOut } from './useSignOut';

type Invite = Extract<InviteDetails, { status: 'valid' }>;

const formatDate = (value: string) => format().dayMonth(value);

const useEnterWorkspace = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  return async ({ workspace_id }: { workspace_id: string }) => {
    queryClient.clear();
    // Someone invited to a supplier has no workspace to enter, only the portal
    if ((await queryClient.fetchQuery(currentUserQuery))?.supplier_only) {
      await navigate({ to: '/supplier' });
      return;
    }
    await navigate({ to: '/$workspace', params: { workspace: workspace_id } });
  };
};

const NewAccount = ({ token, invite }: { token: string; invite: Invite }) => {
  const enter = useEnterWorkspace();
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const personal = [name, invite.email, invite.workspace_name];

  const accept = useMutation({
    mutationFn: () => api.invitations.accept({ token, name, password }),
    onSuccess: enter
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    accept.mutate();
  };

  return (
    <Form onSubmit={submit}>
      <Field name="email">
        <FieldLabel>{t('auth.emailFromTheInvite')}</FieldLabel>
        <Input size="lg" autoComplete="username" readOnly value={invite.email} />
      </Field>
      <Field name="name">
        <FieldLabel>{t('auth.yourName')}</FieldLabel>
        <Input
          size="lg"
          autoComplete="name"
          required
          value={name}
          onChange={event => setName(event.target.value)}
        />
      </Field>
      <Field name="password">
        <FieldLabel>{t('common.password')}</FieldLabel>
        <Input
          size="lg"
          type="password"
          autoComplete="new-password"
          required
          value={password}
          onChange={event => setPassword(event.target.value)}
        />
      </Field>
      <PasswordRules password={password} personal={personal} />
      {accept.error && (
        <p className={styles.error} role="alert">
          {errorMessage(accept.error)}
        </p>
      )}
      <Button
        size="lg"
        type="submit"
        disabled={
          accept.isPending || !name.trim() || unmetPasswordRules(password, personal).length > 0
        }
      >
        {t('auth.createAccountAndJoin')}
      </Button>
    </Form>
  );
};

/** For an invited address that already has an account, which has to sign in first. */
const ExistingAccount = ({ token, invite }: { token: string; invite: Invite }) => {
  const enter = useEnterWorkspace();
  const signOut = useSignOut();
  const queryClient = useQueryClient();
  const me = useQuery(currentUserQuery);
  const accept = useMutation({
    mutationFn: () => api.session.acceptInvite({ token }),
    onSuccess: enter
  });

  if (me.isPending) return null;
  if (!me.data) {
    return (
      <>
        <p className={styles.muted}>{t('auth.youAlreadyHaveAnAccount')}</p>
        {/* Stays here, now signed in, so that the invite can be accepted */}
        <PasswordForm onSignedIn={() => queryClient.resetQueries()} username={invite.email} />
        <Link className={styles.link} to="/forgot-password">
          {t('auth.forgotPassword')}
        </Link>
      </>
    );
  }
  if (me.data.email?.toLowerCase() !== invite.email) {
    return (
      <>
        <p className={styles.muted}>
          {t('auth.youAreSignedInAs', { display_name: me.data.display_name, email: invite.email })}
        </p>
        <Button size="lg" onClick={() => signOut()}>
          {t('common.signOut')}
        </Button>
      </>
    );
  }
  return (
    <>
      {accept.error && (
        <p className={styles.error} role="alert">
          {errorMessage(accept.error)}
        </p>
      )}
      <Button size="lg" disabled={accept.isPending} onClick={() => accept.mutate()}>
        {t('auth.join', { workspace_name: invite.workspace_name })}
      </Button>
    </>
  );
};

export const AcceptInvitePage = () => {
  // In the fragment, which browsers do not send to the server
  const token = useLocation().hash;
  const invite = useQuery({
    queryKey: ['invite', token],
    queryFn: () => api.invitations.lookup({ token }),
    enabled: token !== '',
    gcTime: 0
  });
  const decline = useMutation({
    mutationFn: () => api.invitations.decline({ token })
  });

  if (decline.isSuccess) {
    return (
      <AuthCard title={t('auth.inviteDeclined')}>
        <p className={styles.muted}>{t('auth.nothingWasCreatedAndThis')}</p>
      </AuthCard>
    );
  }

  if (token === '' || (invite.data && invite.data.status !== 'valid')) {
    return (
      <AuthCard title={t('auth.inviteNoLongerValid')}>
        <p className={styles.muted}>
          {invite.data?.status === 'expired'
            ? t('auth.thisInviteHasExpiredAsk')
            : t('auth.itMayHaveBeenUsed')}
        </p>
        <Link className={styles.link} to="/login">
          {t('auth.signIn')}
        </Link>
      </AuthCard>
    );
  }

  if (invite.data?.status !== 'valid') {
    return (
      <AuthCard title={t('auth.invite')}>
        {invite.error && (
          <p className={styles.error} role="alert">
            {errorMessage(invite.error)}
          </p>
        )}
      </AuthCard>
    );
  }

  const details = invite.data;
  const Accept = details.has_account ? ExistingAccount : NewAccount;

  return (
    <AuthCard title={t('auth.join', { workspace_name: details.workspace_name })}>
      <p className={styles.muted}>
        {t('auth.invitedYouOnTheInvite', {
          invited_by: details.invited_by,
          formatDate: formatDate(details.invited_at),
          formatDate2: formatDate(details.expires_at)
        })}
      </p>
      <dl className={styles.facts}>
        <dt>{t('auth.workspace')}</dt>
        <dd>{details.workspace_name}</dd>
        <dt>{details.roles.length > 1 ? t('common.roles') : t('common.role')}</dt>
        <dd>
          {details.roles
            .map(role => {
              const label = roleLabelOfName(role.label);
              return role.limited ? t('auth.limitedRole', { role: label }) : label;
            })
            .join(', ')}
        </dd>
      </dl>
      <Accept token={token} invite={details} />
      {decline.error && (
        <p className={styles.error} role="alert">
          {errorMessage(decline.error)}
        </p>
      )}
      <p className={styles.muted}>
        {t('auth.notYou')}{' '}
        <Button
          variant="ghost"
          size="sm"
          disabled={decline.isPending}
          onClick={() => decline.mutate()}
        >
          {t('auth.declineTheInvite')}
        </Button>
      </p>
    </AuthCard>
  );
};
