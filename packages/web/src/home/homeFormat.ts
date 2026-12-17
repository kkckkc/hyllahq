import type { HomeAttention, HomeChannel } from '@hyllahq/api-types/homeContract';

export type Tone = 'good' | 'warn' | 'review' | 'idle';

export type AttentionCard = {
  key: 'reviews' | 'conflicts' | 'rejections' | 'licences';
  count: number;
  tone: Tone;
};

/** The cards of what waits for the user, leaving out those with nothing waiting. */
export const attentionCards = (attention: HomeAttention): AttentionCard[] =>
  (
    [
      {
        key: 'reviews',
        count:
          attention.change_requests +
          attention.ai_proposals +
          attention.ai_classifications +
          attention.ai_tags,
        tone: 'review'
      },
      { key: 'conflicts', count: attention.conflicts, tone: 'warn' },
      { key: 'rejections', count: attention.rejected_records, tone: 'warn' },
      { key: 'licences', count: attention.licences_expiring, tone: 'idle' }
    ] satisfies AttentionCard[]
  ).filter(card => card.count > 0);

/** The share of a channel's records that are valid, as a whole percentage rounded down. */
export const validShare = (channel: HomeChannel): number | null =>
  channel.records === 0 ? null : Math.floor((channel.valid / channel.records) * 100);

/**
 * How a channel is doing: good when everything is valid and its latest delivery went through,
 * idle when it has nothing scored, and otherwise something to look at.
 */
export const channelTone = (channel: HomeChannel): Tone => {
  if (channel.records === 0) return 'idle';
  if (channel.last_delivery?.status === 'failed') return 'warn';
  return channel.valid === channel.records ? 'good' : 'warn';
};
