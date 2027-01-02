import {
  type DeliveryTarget,
  isFeedFormat,
  type LivePreview
} from '@hyllahq/api-types/deliveriesContract';
import { ChannelTargetsField } from '../channels/ChannelTargetsField';
import { releaseProblem } from '../channels/deliveryFollows';
import { t } from '../i18n/i18n';
import type { useChannelTargets } from '../targets/targetQueries';

const problemOf = (target: DeliveryTarget) =>
  releaseProblem(target) ?? (target.enabled ? null : t('channels.deliveryDisabled'));

/** Where a release goes, which decides the channels and locales it is made for. */
export const ReleaseTargetsField = ({
  available,
  selected,
  previews,
  changesOnly,
  stacked,
  onChange
}: {
  available: ReturnType<typeof useChannelTargets>;
  selected: readonly string[];
  /** What the criteria match for each target, when they are being chosen */
  previews?: readonly LivePreview[] | undefined;
  /** Whether only what changed is sent, which not every target can take */
  changesOnly: boolean;
  stacked?: boolean | undefined;
  onChange: (targets: string[]) => void;
}) => (
  <ChannelTargetsField
    available={available}
    selected={selected}
    previews={previews}
    problemOf={problemOf}
    stacked={stacked}
    noteOf={target =>
      changesOnly && problemOf(target) === null && isFeedFormat(target.format)
        ? t('channels.publicationAlwaysComplete')
        : null
    }
    onChange={onChange}
  />
);
