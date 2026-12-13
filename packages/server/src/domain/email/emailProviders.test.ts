import { describe, expect, it, vi } from 'vitest';
import { overrideRecipientDomain, PermanentEmailError, RetryableEmailError } from './emailDelivery';
import { createEmailProvider, ResendEmailProvider, SmtpEmailProvider } from './emailProviders';

const message = {
  to: 'alice@example.com',
  from: 'hyllahq@example.com',
  subject: 'A notification',
  html: '<p>A notification</p>',
  text: 'A notification',
  idempotencyKey: 'invite:1'
};

const transporterForTest = () => {
  const sendMail = vi.fn<() => Promise<{ messageId: string }>>();
  return {
    transporter: { sendMail } as unknown as ConstructorParameters<typeof SmtpEmailProvider>[0],
    sendMail
  };
};

describe('email delivery helpers', () => {
  it('rewrites only the recipient domain while preserving the local part', () => {
    expect(overrideRecipientDomain('alice+test@example.com', 'mail.test')).toBe(
      'alice+test@mail.test'
    );
  });

  it('leaves recipients unchanged when no override is configured', () => {
    expect(overrideRecipientDomain('alice@example.com', null)).toBe('alice@example.com');
  });

  it('rejects malformed recipient domains', () => {
    expect(() => overrideRecipientDomain('alice@example.com', '.invalid')).toThrow();
  });
});

describe('SmtpEmailProvider', () => {
  it('sends the email contents and returns the SMTP message ID', async () => {
    const { transporter, sendMail } = transporterForTest();
    sendMail.mockResolvedValue({ messageId: '<message-1@example.com>' });
    const provider = new SmtpEmailProvider(transporter);

    await expect(provider.send(message, new AbortController().signal)).resolves.toEqual({
      id: '<message-1@example.com>'
    });
    expect(sendMail).toHaveBeenCalledWith({
      from: message.from,
      to: message.to,
      subject: message.subject,
      html: message.html,
      text: message.text
    });
  });

  it('retries transient SMTP responses and connection failures', async () => {
    const transientResponse = Object.assign(new Error('mailbox temporarily unavailable'), {
      responseCode: 421
    });
    const connectionFailure = Object.assign(new Error('connection timed out'), {
      code: 'ETIMEDOUT'
    });

    for (const error of [transientResponse, connectionFailure]) {
      const { transporter, sendMail } = transporterForTest();
      sendMail.mockRejectedValue(error);
      const provider = new SmtpEmailProvider(transporter);

      await expect(provider.send(message, new AbortController().signal)).rejects.toBeInstanceOf(
        RetryableEmailError
      );
    }
  });

  it('marks permanent SMTP responses as permanent failures', async () => {
    const { transporter, sendMail } = transporterForTest();
    sendMail.mockRejectedValue(
      Object.assign(new Error('authentication failed'), { responseCode: 535 })
    );
    const provider = new SmtpEmailProvider(transporter);

    await expect(provider.send(message, new AbortController().signal)).rejects.toBeInstanceOf(
      PermanentEmailError
    );
  });
});

describe('ResendEmailProvider', () => {
  it('sends the email contents with an idempotency key and returns the message ID', async () => {
    const send = vi.fn().mockResolvedValue({ data: { id: 'resend-message-1' }, error: null });
    const client = { emails: { send } } as unknown as ConstructorParameters<
      typeof ResendEmailProvider
    >[0];
    const provider = new ResendEmailProvider(client);

    await expect(provider.send(message, new AbortController().signal)).resolves.toEqual({
      id: 'resend-message-1'
    });
    expect(send).toHaveBeenCalledWith(
      {
        from: message.from,
        to: [message.to],
        subject: message.subject,
        html: message.html,
        text: message.text
      },
      { idempotencyKey: message.idempotencyKey }
    );
  });

  it('classifies transient Resend responses as retryable', async () => {
    for (const statusCode of [408, 429, 503]) {
      const send = vi.fn().mockResolvedValue({
        data: null,
        error: Object.assign(new Error(`Resend status ${statusCode}`), { statusCode })
      });
      const client = { emails: { send } } as unknown as ConstructorParameters<
        typeof ResendEmailProvider
      >[0];

      await expect(
        new ResendEmailProvider(client).send(message, new AbortController().signal)
      ).rejects.toBeInstanceOf(RetryableEmailError);
    }
  });

  it('classifies permanent responses and missing IDs correctly', async () => {
    const permanentSend = vi.fn().mockResolvedValue({
      data: null,
      error: Object.assign(new Error('invalid recipient'), { statusCode: 400 })
    });
    const permanentClient = {
      emails: { send: permanentSend }
    } as unknown as ConstructorParameters<typeof ResendEmailProvider>[0];
    await expect(
      new ResendEmailProvider(permanentClient).send(message, new AbortController().signal)
    ).rejects.toBeInstanceOf(PermanentEmailError);

    const missingIdSend = vi.fn().mockResolvedValue({ data: {}, error: null });
    const missingIdClient = {
      emails: { send: missingIdSend }
    } as unknown as ConstructorParameters<typeof ResendEmailProvider>[0];
    await expect(
      new ResendEmailProvider(missingIdClient).send(message, new AbortController().signal)
    ).rejects.toBeInstanceOf(RetryableEmailError);
  });

  it('does not call Resend when delivery is already aborted', async () => {
    const send = vi.fn();
    const client = { emails: { send } } as unknown as ConstructorParameters<
      typeof ResendEmailProvider
    >[0];
    const controller = new AbortController();
    controller.abort(new Error('cancelled'));

    await expect(new ResendEmailProvider(client).send(message, controller.signal)).rejects.toThrow(
      'cancelled'
    );
    expect(send).not.toHaveBeenCalled();
  });
});

describe('createEmailProvider', () => {
  const shared = { from: 'hyllahq@example.com', publicAppUrl: 'http://localhost:5180' };

  it('creates the configured provider', () => {
    expect(createEmailProvider({ ...shared, provider: 'log' }).name).toBe('log');
    expect(createEmailProvider({ ...shared, provider: 'resend', resendApiKey: 'key' }).name).toBe(
      'resend'
    );
    expect(
      createEmailProvider({
        ...shared,
        provider: 'smtp',
        smtp: { host: 'smtp.example.com', port: 465, secure: true }
      }).name
    ).toBe('smtp');
  });
});
