import { expect, it } from 'vitest';
import { channelPageSearch } from './channelPageSearch';

it('reads the tab beside what is asked of the report, and leaves out the first', () => {
  expect(channelPageSearch({ tab: 'targets' })).toEqual({ tab: 'targets' });
  expect(channelPageSearch({ tab: 'overview', issue: 'rejected' })).toEqual({ issue: 'rejected' });
  expect(channelPageSearch({ tab: 'other' })).toEqual({});
});
