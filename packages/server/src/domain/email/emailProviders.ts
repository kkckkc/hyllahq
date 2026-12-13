import nodemailer from 'nodemailer';
import { Resend } from 'resend';
import type { EmailConfig } from '../../config';
import { createLogger } from '../../utils/logger';
import {
  type EmailMessage,
  type EmailProvider,
  PermanentEmailError,
  RetryableEmailError
} from './emailDelivery';

const logger = createLogger('email');

const responseStatus = (error: unknown) => {
  if (typeof error !== 'object' || error == null) return undefined;
  const value = (error as { statusCode?: unknown }).statusCode;
  return typeof value === 'number' ? value : undefined;
};

export class ResendEmailProvider implements EmailProvider {
  readonly name = 'resend';

  constructor(private readonly client: Resend) {}

  async send(message: EmailMessage, signal: AbortSignal) {
    if (signal.aborted) throw signal.reason ?? new Error('Email delivery aborted');
    const result = await this.client.emails.send(
      {
        from: message.from,
        to: [message.to],
        subject: message.subject,
        html: message.html,
        text: message.text
      },
      { idempotencyKey: message.idempotencyKey }
    );
    if (result.error) {
      const status = responseStatus(result.error);
      const errorMessage = result.error.message ?? 'Resend rejected the email';
      if (status === 408 || status === 429 || (status != null && status >= 500)) {
        throw new RetryableEmailError(errorMessage);
      }
      throw new PermanentEmailError(errorMessage);
    }
    if (!result.data?.id) throw new RetryableEmailError('Resend returned no message ID');
    return { id: result.data.id };
  }
}

type SmtpError = {
  code?: unknown;
  responseCode?: unknown;
};

const smtpResponseCode = (error: unknown) => {
  if (typeof error !== 'object' || error == null) return undefined;
  const value = (error as SmtpError).responseCode;
  return typeof value === 'number' ? value : undefined;
};

const smtpErrorCode = (error: unknown) => {
  if (typeof error !== 'object' || error == null) return undefined;
  const value = (error as SmtpError).code;
  return typeof value === 'string' ? value : undefined;
};

const retryableSmtpErrorCodes = new Set([
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ECONNRESET',
  'ECONNABORTED',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EPIPE',
  'ESOCKET',
  'ETIMEDOUT'
]);

const smtpErrorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

const toEmailError = (error: unknown) => {
  const responseCode = smtpResponseCode(error);
  const errorMessage = smtpErrorMessage(error);
  if (
    (responseCode != null && responseCode >= 400 && responseCode < 500) ||
    retryableSmtpErrorCodes.has(smtpErrorCode(error) ?? '')
  ) {
    return new RetryableEmailError(errorMessage);
  }
  return new PermanentEmailError(errorMessage);
};

export class SmtpEmailProvider implements EmailProvider {
  readonly name = 'smtp';

  constructor(private readonly transporter: ReturnType<typeof nodemailer.createTransport>) {}

  async send(message: EmailMessage, signal: AbortSignal) {
    if (signal.aborted) throw signal.reason ?? new Error('Email delivery aborted');
    try {
      const result = await this.transporter.sendMail({
        from: message.from,
        to: message.to,
        subject: message.subject,
        html: message.html,
        text: message.text
      });
      if (!result.messageId) throw new RetryableEmailError('SMTP returned no message ID');
      return { id: result.messageId };
    } catch (error) {
      if (error instanceof RetryableEmailError || error instanceof PermanentEmailError) {
        throw error;
      }
      throw toEmailError(error);
    }
  }
}

/** For local development: the message, and so the link in it, is printed instead of sent. */
export class LogEmailProvider implements EmailProvider {
  readonly name = 'log';

  async send(message: EmailMessage, _signal: AbortSignal) {
    logger.info(`Email to ${message.to}: ${message.subject}\n${message.text}`);
    return { id: `log-${globalThis.crypto.randomUUID()}` };
  }
}

export const createEmailProvider = (config: EmailConfig): EmailProvider => {
  if (config.provider === 'log') return new LogEmailProvider();
  if (config.provider === 'resend') {
    return new ResendEmailProvider(new Resend(config.resendApiKey));
  }
  const { host, port, secure, auth } = config.smtp;
  return new SmtpEmailProvider(
    nodemailer.createTransport({ host, port, secure, ...(auth ? { auth } : {}) })
  );
};
