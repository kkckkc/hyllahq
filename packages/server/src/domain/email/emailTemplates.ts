import type { Translator } from '../../i18n/translator';

export type EmailContent = { subject: string; text: string; html: string };

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

type Email = {
  subject: string;
  title: string;
  paragraphs: string[];
  action?: { label: string; url: string };
};

const render = (
  { language }: Translator,
  { subject, title, paragraphs, action }: Email
): EmailContent => ({
  // Names are part of subjects, and a line break there would be read as another header
  subject: subject.replace(/\s+/g, ' '),
  text: [title, ...paragraphs, ...(action ? [`${action.label}: ${action.url}`] : [])].join('\n\n'),
  html: [
    `<main lang="${language}"><h1>${escapeHtml(title)}</h1>`,
    ...paragraphs.map(paragraph => `<p>${escapeHtml(paragraph)}</p>`),
    ...(action
      ? [`<p><a href="${escapeHtml(action.url)}">${escapeHtml(action.label)}</a></p>`]
      : []),
    '</main>'
  ].join('')
});

export const inviteEmail = (
  translator: Translator,
  invite: { inviter: string; workspace: string; url: string; expiresAt: Date }
) => {
  const { t, format } = translator;
  const names = { inviter: invite.inviter, workspace: invite.workspace };
  return render(translator, {
    subject: t('email.invite.subject', names),
    title: t('email.invite.title', names),
    paragraphs: [
      t('email.invite.invited', names),
      t('email.invite.validity', { date: format.date(invite.expiresAt) })
    ],
    action: { label: t('email.invite.action'), url: invite.url }
  });
};

export const passwordResetEmail = (
  translator: Translator,
  reset: { url: string; minutes: number }
) => {
  const { t } = translator;
  return render(translator, {
    subject: t('email.reset.subject'),
    title: t('email.reset.title'),
    paragraphs: [t('email.reset.validity', { minutes: reset.minutes })],
    action: { label: t('email.reset.action'), url: reset.url }
  });
};

export const passwordChangedEmail = (translator: Translator) => {
  const { t } = translator;
  return render(translator, {
    subject: t('email.changed.subject'),
    title: t('email.changed.title'),
    paragraphs: [t('email.changed.notYou')]
  });
};

export const notificationEmail = (
  translator: Translator,
  notification: { title: string; body: string; url: string }
) => {
  const { t } = translator;
  return render(translator, {
    subject: notification.title,
    title: notification.title,
    paragraphs: [...(notification.body ? [notification.body] : []), t('email.notification.why')],
    action: { label: t('email.notification.action'), url: notification.url }
  });
};

export const notificationDigestEmail = (
  translator: Translator,
  digest: {
    workspace: string;
    notifications: { title: string; body: string }[];
    /** How many more there are than those listed */
    more: number;
    url: string;
  }
) => {
  const { t } = translator;
  const { workspace, notifications, more } = digest;
  return render(translator, {
    subject: t('email.digest.subject', { count: notifications.length + more, workspace }),
    title: t('email.digest.title', { workspace }),
    paragraphs: [
      ...notifications.map(({ title, body }) => (body ? `${title}: ${body}` : title)),
      ...(more > 0 ? [t('email.digest.more', { count: more })] : []),
      t('email.notification.why')
    ],
    action: { label: t('email.digest.action'), url: digest.url }
  });
};
