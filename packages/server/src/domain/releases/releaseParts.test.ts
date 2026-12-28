import { publicationOptionFields } from '@hyllahq/api-types/releasesContract';
import { expect, it } from 'vitest';
import { planParts } from './releaseParts';

const target = (
  id: string,
  channel_code: string,
  locale: string,
  follows = 'releases' as const
) => ({
  id,
  name: id,
  channel_code,
  locale,
  format: 'json' as const,
  follows
});
const options = (...targets: string[]) =>
  publicationOptionFields.parse({ timing: { mode: 'now' }, targets, exclusions: ['one'] });

it('makes a part for each channel and locale of the targets', () => {
  const found = [
    target('a', 'web', 'en'),
    target('b', 'web', 'sv'),
    target('c', 'app', 'en'),
    target('d', 'web', 'en')
  ];
  expect(planParts(options('a', 'b', 'c', 'd', 'a'), found)).toEqual([
    { channel_code: 'web', locale: 'en', options: options('a', 'd') },
    { channel_code: 'web', locale: 'sv', options: options('b') },
    { channel_code: 'app', locale: 'en', options: options('c') }
  ]);
});

it('refuses a target it does not know or that takes no releases', () => {
  expect(planParts(options('gone'), [])).toContain('not there');
  const live = { ...target('a', 'web', 'en'), follows: 'live' as const };
  expect(planParts(options('a'), [live])).toContain('follows live data');
});

it('keeps a target that is gone with the channel it had', () => {
  const known = [{ channel_code: 'web', locale: 'en', targets: ['gone'] }];
  expect(planParts(options('gone', 'c'), [target('c', 'app', 'en')], known)).toEqual([
    { channel_code: 'web', locale: 'en', options: options('gone') },
    { channel_code: 'app', locale: 'en', options: options('c') }
  ]);
});
