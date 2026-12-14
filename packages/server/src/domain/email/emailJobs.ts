import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { EmailConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { translatorFor } from '../../i18n/translator';
import { createLinkToken, hashLinkToken, PASSWORD_RESET_TTL_MS } from '../auth/authLinks';
import { recordSecurityEvent } from '../auth/securityEvents';
import type { AnyJobDefinition, JobContext, JobDefinition } from '../jobs/jobDefinition';
import { PermanentJobError } from '../jobs/jobRetry';
import { type EmailProvider, overrideRecipientDomain, PermanentEmailError } from './emailDelivery';
import { createEmailProvider } from './emailProviders';
import {
  type EmailContent,
  inviteEmail,
  passwordChangedEmail,
  passwordResetEmail
} from './emailTemplates';

/*
 * The payloads name what to send, never a token: the job creates the token and stores its hash
 * just before sending, so that no usable link is kept in the job run. A retry replaces the token.
 */
const invitePayload = z.object({ inviteId: z.string() });
const resetPayload = z.object({ email: z.string() });
const changedPayload = z.object({ userId: z.string() });

export const inviteEmailJob = { type: 'email.invite', payloadSchema: invitePayload };
export const passwordResetEmailJob = { type: 'email.password-reset', payloadSchema: resetPayload };
export const passwordChangedEmailJob = {
  type: 'email.password-changed',
  payloadSchema: changedPayload
};

export type EmailSender = {
  publicAppUrl: string;
  send: (context: JobContext<unknown>, to: string, content: EmailContent) => Promise<void>;
};

export const createEmailSender = (
  config: EmailConfig,
  provider: EmailProvider = createEmailProvider(config)
): EmailSender => ({
  publicAppUrl: config.publicAppUrl,
  send: async (context, to, content) => {
    try {
      await provider.send(
        {
          ...content,
          from: config.from,
          to: overrideRecipientDomain(to, config.recipientDomainOverride ?? null),
          // Per attempt, as each attempt has a link of its own
          idempotencyKey: `${context.runId}:${context.attempt}`
        },
        context.signal
      );
    } catch (error) {
      if (error instanceof PermanentEmailError) throw new PermanentJobError(error.message);
      throw error;
    }
  }
});

export const createEmailJobs = (
  db: DatabaseAdapter,
  sender: EmailSender | undefined
): AnyJobDefinition[] => {
  const configured = () => {
    if (!sender) throw new PermanentJobError('Email is not configured');
    return sender;
  };

  const invite: JobDefinition<z.infer<typeof invitePayload>> = {
    ...inviteEmailJob,
    handler: async context => {
      const { inviteId } = context.payload;
      const found = await db.auth.getInvite(inviteId);
      if (found?.status !== 'pending' || found.expires_at <= new Date()) return { sent: false };
      const { publicAppUrl, send } = configured();
      const [workspace, inviter] = await Promise.all([
        db.workspaces.getWorkspace(found.workspace_id),
        db.auth.getUser(found.invited_by)
      ]);
      if (!workspace || !inviter) return { sent: false };
      // Their own language if they have an account already, else that of who invited them
      const invitee = await db.auth.getUserByEmail(found.email);

      const token = createLinkToken();
      // Stored first, so that the link works as soon as it arrives
      await db.auth.updateInvite(inviteId, { token_hash: hashLinkToken(token) });
      await send(
        context,
        found.email,
        inviteEmail(translatorFor(invitee ?? inviter), {
          inviter: inviter.display_name,
          workspace: workspace.name,
          url: `${publicAppUrl}/accept-invite#${token}`,
          expiresAt: found.expires_at
        })
      );
      await db.auth.updateInvite(inviteId, { sent_at: new Date(), send_failed: false });
      return { sent: true };
    },
    onFailed: async run => {
      const payload = invitePayload.safeParse(run.payload);
      if (payload.success) {
        await db.auth.updateInvite(payload.data.inviteId, { send_failed: true });
      }
    }
  };

  const reset: JobDefinition<z.infer<typeof resetPayload>> = {
    ...passwordResetEmailJob,
    handler: async context => {
      // Looked up here, so that the request takes as long whether or not there is an account
      const user = await db.auth.getUserByEmail(context.payload.email);
      if (
        !user?.email ||
        !user.is_active ||
        user.kind !== 'person' ||
        user.auth_provider !== 'local'
      ) {
        return { sent: false };
      }
      const { publicAppUrl, send } = configured();
      const token = createLinkToken();
      const now = new Date();
      await db.auth.createPasswordReset({
        id: randomUUID(),
        user_id: user.id,
        token_hash: hashLinkToken(token),
        created_at: now,
        expires_at: new Date(now.getTime() + PASSWORD_RESET_TTL_MS),
        consumed_at: null
      });
      await send(
        context,
        user.email,
        passwordResetEmail(translatorFor(user), {
          url: `${publicAppUrl}/reset-password#${token}`,
          minutes: PASSWORD_RESET_TTL_MS / 60_000
        })
      );
      await recordSecurityEvent(db, {
        type: 'password_reset_requested',
        username: user.username,
        user_id: user.id,
        client_ip: null
      });
      return { sent: true };
    }
  };

  const changed: JobDefinition<z.infer<typeof changedPayload>> = {
    ...passwordChangedEmailJob,
    handler: async context => {
      const user = await db.auth.getUser(context.payload.userId);
      if (!user?.email) return { sent: false };
      await configured().send(context, user.email, passwordChangedEmail(translatorFor(user)));
      return { sent: true };
    }
  };

  return [invite, reset, changed];
};
