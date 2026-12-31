import type { DeliveryTarget } from '@hyllahq/api-types/deliveriesContract';
import { recurrenceText } from '../recurring/recurrenceText';
import { TargetProducts } from './TargetProducts';
import { updatesLabel } from './targetText';

/** How often a target is sent something and of what, such as `Every hour · Everything`. */
export const UpdatesDetails = ({ target: { live } }: { target: DeliveryTarget }) =>
  live && (
    <>
      {recurrenceText(live.recurrence)}
      {live.settings !== null && (
        <>
          {' · '}
          <TargetProducts settings={live.settings} />
        </>
      )}
    </>
  );

/** How a target is updated, such as `Automatically · Every hour · Everything`. */
export const TargetUpdates = ({ target }: { target: DeliveryTarget }) => (
  <>
    {updatesLabel(target)}
    {target.live && (
      <>
        {' · '}
        <UpdatesDetails target={target} />
      </>
    )}
  </>
);
