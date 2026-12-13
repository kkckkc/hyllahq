export type EmailMessage = {
  to: string;
  from: string;
  subject: string;
  html: string;
  text: string;
  idempotencyKey: string;
};

export type EmailProvider = {
  name: string;
  send(message: EmailMessage, signal: AbortSignal): Promise<{ id: string }>;
};

export class RetryableEmailError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RetryableEmailError';
  }
}

export class PermanentEmailError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermanentEmailError';
  }
}

/** Sends every message to another domain, so that a test setup cannot reach real people. */
export const overrideRecipientDomain = (email: string, domain: string | null) => {
  if (!domain) return email;
  const at = email.lastIndexOf('@');
  if (at <= 0 || at === email.length - 1) {
    throw new PermanentEmailError('Recipient email address is invalid');
  }
  if (!/^[a-z0-9.-]+$/i.test(domain) || domain.startsWith('.') || domain.endsWith('.')) {
    throw new PermanentEmailError('Recipient domain override is invalid');
  }
  return `${email.slice(0, at)}@${domain}`;
};
