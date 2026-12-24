import { describe, expect, it } from 'vitest';
import { english } from '../../i18n/translator';
import { type NotificationParams, notificationText } from './notificationParams';

const alert = {
  type: 'signal.alert',
  record: 'Backpack',
  channel: 'Web shop',
  kind: 'return_rate',
  value: 0.12,
  count: 1
} satisfies NotificationParams;

describe('notificationText of a signal alert', () => {
  it('says what the value is', () => {
    const { title } = notificationText(alert, english);
    expect(title).toContain('is 12 % in Web shop');
  });

  it('says what the value was before when the alert is about a change', () => {
    const { title } = notificationText({ ...alert, previous: 0.05 }, english);
    expect(title).toContain('went from 5 % to 12 % in Web shop');
  });
});
