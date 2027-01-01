import type { Channel } from '@hyllahq/api-types/channelsContract';
import { type DeliveryTarget, sendsAssetFiles } from '@hyllahq/api-types/deliveriesContract';
import { releaseProblem } from '../channels/deliveryFollows';
import { isPaused } from './targetText';

/**
 * How the target can be delivered to: `available` when it is of the kind for it, and `ready` when
 * nothing stands in the way now. An automatic target is not resumed while required attributes have
 * no source, as nothing could be delivered.
 */
export const targetDeliveries = (
  { paused }: Pick<Channel, 'paused'>,
  target: Pick<
    DeliveryTarget,
    | 'follows'
    | 'format'
    | 'method'
    | 'assets'
    | 'output_template'
    | 'last_run'
    | 'missing_sources'
    | 'enabled'
    | 'live'
  >
) => {
  const status = target.last_run?.status;
  const isUnderway = status === 'queued' || status === 'running';
  const isComplete = target.missing_sources.length === 0;
  return {
    live: {
      available: target.follows !== 'releases',
      ready: paused === null && !isUnderway && isComplete
    },
    files: {
      available: sendsAssetFiles(target),
      // Something has to have been sent for there to be files of it
      ready: paused === null && !isUnderway && target.last_run !== null
    },
    release: { available: releaseProblem(target) === null, ready: paused === null },
    toggle: { ready: isComplete || target.live === null || !isPaused(target) }
  };
};
