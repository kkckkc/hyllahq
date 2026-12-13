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

const formatDate = (value: string) =>
  new Date(value).toLocaleDateString(undefined, { day: 'numeric', month: 'long' });

const useEnterWorkspace = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  return async ({ workspace_id }: { workspace_id: string }) => {
    queryClient.clear();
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
        <FieldLabel>Email, from the invite</FieldLabel>
        <Input size="lg" autoComplete="username" readOnly value={invite.email} />
      </Field>
      <Field name="name">
        <FieldLabel>Your name</FieldLabel>
        <Input
          size="lg"
          autoComplete="name"
          required
          value={name}
          onChange={event => setName(event.target.value)}
        />
      </Field>
      <Field name="password">
        <FieldLabel>Password</FieldLabel>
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
        Create account and join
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
        <p className={styles.muted}>You already have an account. Sign in to accept.</p>
        {/* Stays here, now signed in, so that the invite can be accepted */}
        <PasswordForm onSignedIn={() => queryClient.resetQueries()} username={invite.email} />
        <Link className={styles.link} to="/forgot-password">
          Forgot password?
        </Link>
      </>
    );
  }
  if (me.data.email?.toLowerCase() !== invite.email) {
    return (
      <>
        <p className={styles.muted}>
          You are signed in as {me.data.display_name}. Sign out, then open the link from the email
          again to sign in as {invite.email}.
        </p>
        <Button size="lg" onClick={() => signOut()}>
          Sign out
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
        Join {invite.workspace_name}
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
      <AuthCard title="Invite declined">
        <p className={styles.muted}>Nothing was created, and this link no longer works.</p>
      </AuthCard>
    );
  }

  if (token === '' || (invite.data && invite.data.status !== 'valid')) {
    return (
      <AuthCard title="Invite no longer valid">
        <p className={styles.muted}>
          {invite.data?.status === 'expired'
            ? 'This invite has expired. Ask for a new one.'
            : 'It may have been used, replaced or withdrawn. Ask for a new one.'}
        </p>
        <Link className={styles.link} to="/login">
          Sign in
        </Link>
      </AuthCard>
    );
  }

  if (invite.data?.status !== 'valid') {
    return (
      <AuthCard title="Invite">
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
    <AuthCard title={`Join ${details.workspace_name}`}>
      <p className={styles.muted}>
        {details.invited_by} invited you on {formatDate(details.invited_at)}. The invite is valid
        until {formatDate(details.expires_at)}.
      </p>
      <dl className={styles.facts}>
        <dt>Workspace</dt>
        <dd>{details.workspace_name}</dd>
        <dt>{details.roles.length > 1 ? 'Roles' : 'Role'}</dt>
        <dd>
          {details.roles
            .map(role => (role.limited ? `${role.label} (limited)` : role.label))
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
        Not you, or not expecting this?{' '}
        <Button
          variant="ghost"
          size="sm"
          disabled={decline.isPending}
          onClick={() => decline.mutate()}
        >
          Decline the invite
        </Button>
      </p>
    </AuthCard>
  );
};
