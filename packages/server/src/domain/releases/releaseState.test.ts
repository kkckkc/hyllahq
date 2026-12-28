import { describe, expect, it } from 'vitest';
import { type PublicationState, releaseState, sendingState } from './releaseState';

type Status = Parameters<typeof sendingState>[0][number]['status'];

const part = (state: PublicationState, ...statuses: Status[]) => ({
  state,
  targets: statuses.map(status => ({ status }))
});

describe('releaseState', () => {
  it('is underway while a channel is', () => {
    expect(releaseState([part('published'), part('publishing')])).toBe('publishing');
    expect(releaseState([part('failed'), part('checked')])).toBe('checked');
    expect(releaseState([part('blocked'), part('waiting_approval')])).toBe('waiting_approval');
  });

  it('is partly delivered when a channel got nothing or not all', () => {
    expect(releaseState([part('published'), part('failed')])).toBe('partial');
    expect(releaseState([part('published'), part('blocked', 'skipped')])).toBe('partial');
    expect(releaseState([part('published'), part('partial')])).toBe('partial');
    expect(releaseState([part('published'), part('published')])).toBe('published');
  });

  it('is not held against a channel that nothing changed', () => {
    const upToDate = part('blocked', 'unchanged', 'unchanged');
    expect(releaseState([part('published'), upToDate])).toBe('published');
    expect(releaseState([upToDate])).toBe('blocked');
  });

  it('ends without anything sent', () => {
    expect(releaseState([part('cancelled'), part('cancelled')])).toBe('cancelled');
    expect(releaseState([part('blocked', 'skipped'), part('failed')])).toBe('failed');
    expect(releaseState([part('blocked', 'skipped')])).toBe('blocked');
  });
});

describe('sendingState', () => {
  it('follows the targets', () => {
    expect(sendingState(part('publishing', 'queued', 'failed').targets)).toBe('publishing');
    expect(sendingState(part('publishing', 'succeeded', 'unchanged').targets)).toBe('published');
    expect(sendingState(part('publishing', 'succeeded', 'skipped').targets)).toBe('partial');
    expect(sendingState(part('publishing', 'failed', 'unchanged').targets)).toBe('failed');
  });
});
