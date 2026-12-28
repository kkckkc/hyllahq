import type { PublicationOptions } from '@hyllahq/api-types/releasesContract';
import type { DeliveryTargetDb } from '../deliveries/db/deliveriesDatabase';
import { releaseProblem } from '../deliveries/deliveryFollows';

export type PartPlace = { channel_code: string; locale: string };
export type PlannedPart = PartPlace & { options: PublicationOptions };
type KnownPart = PartPlace & { targets: readonly string[] };

export const placeKey = ({ channel_code, locale }: PartPlace) =>
  JSON.stringify([channel_code, locale]);

/**
 * The channels and locales a release covers, each with its own of the chosen targets. A target the
 * release had that is gone since stays with its channel, where it is reported as unavailable.
 * Returns the problem when a target cannot be used.
 */
export const planParts = (
  options: PublicationOptions,
  found: readonly (PartPlace & Pick<DeliveryTargetDb, 'id' | 'name' | 'format' | 'follows'>)[],
  known: readonly KnownPart[] = []
): PlannedPart[] | string => {
  const targets = new Map(found.map(target => [target.id, target]));
  const parts = new Map<string, PlannedPart>();
  for (const id of new Set(options.targets)) {
    const target = targets.get(id);
    const place = target ?? known.find(part => part.targets.includes(id));
    if (place === undefined) return 'One of the delivery targets is not there';
    const problem = target === undefined ? null : releaseProblem(target);
    if (problem !== null) return problem;
    const { channel_code, locale } = place;
    const part = parts.get(placeKey(place));
    if (part === undefined) {
      parts.set(placeKey(place), {
        channel_code,
        locale,
        options: { ...options, targets: [id] }
      });
    } else part.options.targets.push(id);
  }
  return [...parts.values()];
};
