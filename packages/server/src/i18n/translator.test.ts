import { describe, expect, it } from 'vitest';
import { notificationText } from '../domain/notifications/notificationParams';
import { inviteEmail, passwordResetEmail } from '../domain/email/emailTemplates';
import { en } from './en';
import { sv } from './sv';
import { english, translatorFor } from './translator';

const swedish = translatorFor({ ui_language: 'sv', time_zone: 'Europe/Stockholm' });

/** Every message by its key, with the placeholders it takes. */
const placeholders = (catalog: object, path = ''): [string, string[]][] =>
  Object.entries(catalog).flatMap(([key, value]) =>
    typeof value === 'string'
      ? [[`${path}${key}`, [...value.matchAll(/\{\{(\w+)/g)].map(match => match[1]!).sort()]]
      : placeholders(value, `${path}${key}.`)
  );

describe('server messages', () => {
  it('take the same values in every language', () => {
    expect(Object.fromEntries(placeholders(sv))).toEqual(Object.fromEntries(placeholders(en)));
  });

  it('writes emails in the language and time zone of the reader', () => {
    const invite = {
      inviter: 'Anna',
      workspace: 'Outdoor',
      url: 'http://pim.test/accept-invite#x',
      expiresAt: new Date('2026-12-09T23:30:00Z')
    };
    expect(inviteEmail(english, invite).text).toContain('valid until 9 Dec 2026');
    const email = inviteEmail(swedish, invite);
    expect(email.subject).toBe('Anna har bjudit in dig till Outdoor');
    // Already the next day in Stockholm
    expect(email.text).toContain('gäller till 2026-12-10');
    expect(passwordResetEmail(swedish, { url: 'u', minutes: 30 }).text).toContain('30 minuter');
  });

  it('words notifications, with the plural that the number asks for', () => {
    const rights = { type: 'asset.rights_expiring', asset: 'a', expires: '2026-12-31' } as const;
    expect(notificationText({ ...rights, days: 1 }, english).title).toBe(
      'Rights to a expire in 1 day'
    );
    expect(notificationText({ ...rights, days: 0 }, swedish).title).toBe(
      'Rättigheterna till a går ut i dag'
    );
    expect(
      notificationText(
        {
          type: 'bulk.finished',
          label: { action: { type: 'set', attribute: 'Färg' }, records: 1200, undo: true },
          changed: 1200,
          skipped: 1,
          failed: 0
        },
        swedish
      ).title
    ).toBe('Ångra: Ange Färg för 1\u00a0200 poster: 1\u00a0200 poster ändrade, 1 hoppades över');
  });

  it('keeps who is unknown in the reader’s language', () => {
    expect(
      notificationText(
        { type: 'change.submitted', user: null, record: 'R', request: 'Title' },
        swedish
      )
    ).toEqual({ title: 'Någon har föreslagit ändringar av R', body: 'Title' });
  });
});
