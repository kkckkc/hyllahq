export type EmailContent = { subject: string; text: string; html: string };

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

type Email = {
  subject: string;
  title: string;
  paragraphs: string[];
  action?: { label: string; url: string };
};

const render = ({ subject, title, paragraphs, action }: Email): EmailContent => ({
  // Names are part of subjects, and a line break there would be read as another header
  subject: subject.replace(/\s+/g, ' '),
  text: [title, ...paragraphs, ...(action ? [`${action.label}: ${action.url}`] : [])].join('\n\n'),
  html: [
    `<main><h1>${escapeHtml(title)}</h1>`,
    ...paragraphs.map(paragraph => `<p>${escapeHtml(paragraph)}</p>`),
    ...(action
      ? [`<p><a href="${escapeHtml(action.url)}">${escapeHtml(action.label)}</a></p>`]
      : []),
    '</main>'
  ].join('')
});

// `en-GB` and UTC, as neither the reader's language nor time zone is known
const formatDate = (date: Date) =>
  date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC'
  });

export const inviteEmail = (invite: {
  inviter: string;
  workspace: string;
  url: string;
  expiresAt: Date;
}) =>
  render({
    subject: `${invite.inviter} invited you to ${invite.workspace}`,
    title: `Join ${invite.workspace}`,
    paragraphs: [
      `${invite.inviter} invited you to the ${invite.workspace} workspace in HyllaHQ.`,
      `The invite is valid until ${formatDate(invite.expiresAt)} and can be used once. If you were not expecting it, you can decline it from the link or ignore this email.`
    ],
    action: { label: 'View the invite', url: invite.url }
  });

export const passwordResetEmail = (reset: { url: string; minutes: number }) =>
  render({
    subject: 'Reset your HyllaHQ password',
    title: 'Reset your password',
    paragraphs: [
      `The link works for ${reset.minutes} minutes and only once. If you did not ask for it, ignore this email: your password is unchanged.`
    ],
    action: { label: 'Choose a new password', url: reset.url }
  });

export const passwordChangedEmail = () =>
  render({
    subject: 'Your HyllaHQ password was changed',
    title: 'Your password was changed',
    paragraphs: [
      'If this was not you, reset your password now and tell your HyllaHQ administrator.'
    ]
  });
